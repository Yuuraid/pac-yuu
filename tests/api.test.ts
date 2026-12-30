import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOGIC_TPS } from "../src/shared/constants";
import { replayInputs } from "../src/shared/engine";
import type { InputEvent } from "../src/shared/types";
import { setDbForTests } from "../netlify/functions/_lib/db";
import { createPlayerKey, signSessionToken } from "../netlify/functions/_lib/security";
import adminRunsHandler from "../netlify/functions/admin-runs";
import leaderboardHandler from "../netlify/functions/leaderboard";
import replayHandler from "../netlify/functions/replay";
import sessionHandler from "../netlify/functions/session";
import submitHandler from "../netlify/functions/submit";

const testDbPath = join(tmpdir(), `pacyuu-test-${Date.now()}.db`);

function makeBackdatedToken(sessionId: string, seed: number, totalTicks: number): string {
  const durationMs = Math.ceil((totalTicks / LOGIC_TPS) * 1000) + 1000;
  return signSessionToken({
    sessionId,
    seed,
    startedAt: Date.now() - durationMs,
  });
}

function cookieFor(key: string): string {
  return `pacyuu_player=${key}`;
}

function submitRequest(
  token: string,
  username: string,
  inputs: InputEvent[],
  playerKey?: string,
  extra?: { confirmRename?: boolean; ip?: string }
): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (playerKey) headers.cookie = cookieFor(playerKey);
  if (extra?.ip) headers["x-forwarded-for"] = extra.ip;
  const body: Record<string, unknown> = { token, username, inputs };
  if (extra?.confirmRename) body.confirmRename = true;
  return new Request("http://localhost/api/submit", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("Leaderboard & Anti-Cheat API", () => {
  beforeAll(() => {
    process.env.ADMIN_KEY = "test-secret-admin-key";
    process.env.SESSION_SECRET = "test-session-secret-0123456789";
    setDbForTests(`file:${testDbPath}`);
  });

  afterAll(() => {
    setDbForTests("file::memory:");
    for (const suffix of ["", "-shm", "-wal"]) {
      try {
        rmSync(`${testDbPath}${suffix}`, { force: true });
      } catch {
        // ignore cleanup errors
      }
    }
  });

  it("issues valid session tokens via POST /api/session", async () => {
    const res = await sessionHandler(new Request("http://localhost/api/session", { method: "POST" }));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { sessionId: string; seed: number; token: string };
    expect(data.sessionId.length).toBeGreaterThan(10);
    expect(data.seed).toBeGreaterThan(0);
    expect(data.token).toContain(".");
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("pacyuu_player=");
    expect(setCookie).toContain("HttpOnly");

    // Existing player cookie is not re-issued
    const existingKey = createPlayerKey();
    const res2 = await sessionHandler(
      new Request("http://localhost/api/session", {
        method: "POST",
        headers: { cookie: cookieFor(existingKey) },
      })
    );
    expect(res2.headers.get("set-cookie")).toBeNull();
  });

  it("verifies replay, stores best score per username, and blocks token reuse & speedhacks", async () => {
    const seed = 9999;
    const ownerA = createPlayerKey();
    const ownerB = createPlayerKey();
    const inputsLow: InputEvent[] = [];
    const lowSim = replayInputs(seed, inputsLow);
    expect(lowSim.valid).toBe(true);

    // 1. Speedhack attempt: token started 100ms ago for a multi-second run -> rejected
    const freshToken = signSessionToken({
      sessionId: "sess-speedhack-1",
      seed,
      startedAt: Date.now() - 100,
    });
    const speedRes = await submitHandler(
      new Request("http://localhost/api/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: freshToken, username: "SpeedCheater", inputs: inputsLow }),
      })
    );
    expect(speedRes.status).toBe(400);

    // 2. Valid run submission
    const token1 = makeBackdatedToken("sess-valid-1", seed, lowSim.totalTicks);
    const okRes1 = await submitHandler(
      submitRequest(token1, "Nanafi", inputsLow, ownerA)
    );
    expect(okRes1.status).toBe(200);
    const okData1 = (await okRes1.json()) as {
      runId: string;
      publicTag: string;
      verifiedScore: number;
      bestScore: number;
      improved: boolean;
      rank: number;
    };
    expect(okData1.verifiedScore).toBe(lowSim.score);
    expect(okData1.improved).toBe(true);
    expect(okData1.rank).toBe(1);
    expect(okData1.publicTag).toMatch(/^[A-Z2-9]{4}$/);

    // 3. Reusing the exact same token -> rejected (409)
    const dupRes = await submitHandler(submitRequest(token1, "Nanafi", inputsLow, ownerA));
    expect(dupRes.status).toBe(409);

    // 4. Another player cannot take a registered name, and cannot steal it with a higher score
    const inputsHigh: InputEvent[] = [[50, "R"], [90, "U"], [135, "L"], [185, "U"]];
    const highSim = replayInputs(seed, inputsHigh);
    expect(highSim.valid).toBe(true);

    const tokenB = makeBackdatedToken("sess-valid-1b", seed, highSim.totalTicks);
    const takenRes = await submitHandler(submitRequest(tokenB, "nanafi", inputsHigh, ownerB));
    expect(takenRes.status).toBe(409);

    // 5. Higher score run under same username (different casing) by the same owner updates leaderboard
    const token2 = makeBackdatedToken("sess-valid-2", seed, highSim.totalTicks);
    const okRes2 = await submitHandler(submitRequest(token2, "nanafi", inputsHigh, ownerA));
    expect(okRes2.status).toBe(200);
    const okData2 = (await okRes2.json()) as {
      verifiedScore: number;
      bestScore: number;
      publicTag: string;
    };
    expect(okData2.bestScore).toBe(Math.max(lowSim.score, highSim.score));
    expect(okData2.publicTag).toBe(okData1.publicTag);

    // 6. Same owner submitting a different name gets a rename confirmation prompt (entry unchanged)
    const tokenOwn = makeBackdatedToken("sess-valid-3", seed, lowSim.totalTicks);
    const secondNameRes = await submitHandler(submitRequest(tokenOwn, "OtherName", inputsLow, ownerA));
    expect(secondNameRes.status).toBe(409);
    const secondNameBody = (await secondNameRes.json()) as {
      code: string;
      error: string;
      currentName: string;
      currentScore: number;
    };
    expect(secondNameBody.code).toBe("NAME_CHANGE_REQUIRED");
    expect(secondNameBody.error).toContain("OtherName");
    expect(secondNameBody.currentScore).toBe(Math.max(lowSim.score, highSim.score));

    // 7. Submitting without a cookie issues a new player cookie
    const tokenNew = makeBackdatedToken("sess-valid-4", seed, lowSim.totalTicks);
    const newPlayerRes = await submitHandler(submitRequest(tokenNew, "FreshPlayer", inputsLow));
    expect(newPlayerRes.status).toBe(200);
    expect(newPlayerRes.headers.get("set-cookie") ?? "").toContain("pacyuu_player=");

    // 8. Public leaderboard returns only 1 row for Nanafi and leaks no ipHash/inputs
    const lbRes = await leaderboardHandler(new Request("http://localhost/api/leaderboard"));
    expect(lbRes.status).toBe(200);
    const lbData = (await lbRes.json()) as {
      entries: Array<Record<string, unknown> & { username: string }>;
      me?: unknown;
    };
    expect(lbData.me ?? null).toBeNull();
    const nanafiRow = lbData.entries.find((e) => e.username.toLowerCase() === "nanafi");
    expect(nanafiRow).toBeDefined();
    expect(nanafiRow!.score).toBe(Math.max(lowSim.score, highSim.score));
    expect(nanafiRow!.publicTag).toBe(okData1.publicTag);
    expect(nanafiRow!.ipHash).toBeUndefined();
    expect(nanafiRow!.runId).toBeUndefined();
    expect(lbData.entries.filter((e) => e.username.toLowerCase() === "nanafi")).toHaveLength(1);

    // Player cookie identifies the caller's own entry for the score card
    const lbMineRes = await leaderboardHandler(
      new Request("http://localhost/api/leaderboard", {
        headers: { cookie: cookieFor(ownerA) },
      })
    );
    const lbMine = (await lbMineRes.json()) as {
      me: { username: string; publicTag: string; score: number; rank: number } | null;
    };
    expect(lbMine.me).not.toBeNull();
    expect(lbMine.me!.publicTag).toBe(okData1.publicTag);
    expect(lbMine.me!.score).toBe(Math.max(lowSim.score, highSim.score));

    // 9. Admin endpoints require valid key
    const unauthAdmin = await adminRunsHandler(new Request("http://localhost/api/admin-runs"));
    expect(unauthAdmin.status).toBe(401);

    const unauthReplay = await replayHandler(
      new Request(`http://localhost/api/replay?id=${okData1.runId}`)
    );
    expect(unauthReplay.status).toBe(401);

    const authAdmin = await adminRunsHandler(
      new Request("http://localhost/api/admin-runs", {
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
    expect(authAdmin.status).toBe(200);
    const adminData = (await authAdmin.json()) as {
      entries: Array<{ runId: string; username: string; publicTag: string; ipHash: string }>;
    };
    const adminNanafi = adminData.entries.find((e) => e.username.toLowerCase() === "nanafi")!;
    expect(adminNanafi).toBeDefined();
    expect(adminNanafi.ipHash).toHaveLength(16);
    expect(adminNanafi.publicTag).toBe(okData1.publicTag);

    const authReplay = await replayHandler(
      new Request(`http://localhost/api/replay?id=${adminNanafi.runId}`, {
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
    expect(authReplay.status).toBe(200);
    const replayData = (await authReplay.json()) as { seed: number; inputs: InputEvent[] };
    expect(replayData.seed).toBe(seed);
    expect(Array.isArray(replayData.inputs)).toBe(true);

    // 10. Admin DELETE requires auth, reverts leaderboard on single-run delete, and wipes on user delete
    const unauthDel = await adminRunsHandler(
      new Request(`http://localhost/api/admin-runs?runId=${adminNanafi.runId}`, {
        method: "DELETE",
      })
    );
    expect(unauthDel.status).toBe(401);

    const delBestRes = await adminRunsHandler(
      new Request(`http://localhost/api/admin-runs?runId=${adminNanafi.runId}`, {
        method: "DELETE",
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
    expect(delBestRes.status).toBe(200);
    const delBestData = (await delBestRes.json()) as {
      ok: boolean;
      deletedRuns: number;
      revertedToScore: number | null;
    };
    expect(delBestData.ok).toBe(true);
    expect(delBestData.deletedRuns).toBe(1);
    expect(delBestData.revertedToScore).toBe(Math.min(lowSim.score, highSim.score));

    const delUserRes = await adminRunsHandler(
      new Request("http://localhost/api/admin-runs?username=Nanafi", {
        method: "DELETE",
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
    expect(delUserRes.status).toBe(200);

    const delFreshRes = await adminRunsHandler(
      new Request("http://localhost/api/admin-runs?username=FreshPlayer", {
        method: "DELETE",
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
    expect(delFreshRes.status).toBe(200);

    const lbAfterDel = await leaderboardHandler(new Request("http://localhost/api/leaderboard"));
    const lbAfterData = (await lbAfterDel.json()) as { entries: unknown[] };
    expect(lbAfterData.entries).toHaveLength(0);
  });

  it("accepts Japanese usernames (1-20 chars, kana/kanji) and deduplicates via NFKC", async () => {
    const seed = 7777;
    const ownerJp1 = createPlayerKey();
    const ownerJp2 = createPlayerKey();
    const ownerJp3 = createPlayerKey();
    const sim = replayInputs(seed, []);
    expect(sim.valid).toBe(true);

    // Single kana username ("ん")
    const tok1 = makeBackdatedToken("sess-jp-1", seed, sim.totalTicks);
    const res1 = await submitHandler(submitRequest(tok1, "ん", [], ownerJp1));
    expect(res1.status).toBe(200);

    // Kanji + katakana + half-width katakana deduplication ("ユウラ" vs "ﾕｳﾗ")
    const tok2 = makeBackdatedToken("sess-jp-2", seed, sim.totalTicks);
    const res2 = await submitHandler(submitRequest(tok2, "夜桜ユウラ", [], ownerJp2));
    expect(res2.status).toBe(200);

    const tok3 = makeBackdatedToken("sess-jp-3", seed, sim.totalTicks);
    const res3 = await submitHandler(submitRequest(tok3, "夜桜ﾕｳﾗ", [], ownerJp2));
    expect(res3.status).toBe(200);

    // Third player cannot claim the kana name
    const tokTaken = makeBackdatedToken("sess-jp-taken", seed, sim.totalTicks);
    const takenJp = await submitHandler(submitRequest(tokTaken, "ん", [], ownerJp3));
    expect(takenJp.status).toBe(409);

    const lbRes = await leaderboardHandler(new Request("http://localhost/api/leaderboard"));
    const lbData = (await lbRes.json()) as {
      entries: Array<{ username: string; publicTag: string }>;
    };
    expect(lbData.entries).toHaveLength(2);
    expect(lbData.entries.every((e) => /^[A-Z2-9]{4}$/.test(e.publicTag))).toBe(true);

    // Reject control / invalid symbols
    const tokBad = makeBackdatedToken("sess-jp-bad", seed, sim.totalTicks);
    const badRes = await submitHandler(submitRequest(tokBad, "ゆら<script>", [], ownerJp3));
    expect(badRes.status).toBe(400);

    // Admin delete works cleanly with Japanese usernames
    const delJp = await adminRunsHandler(
      new Request(`http://localhost/api/admin-runs?username=${encodeURIComponent("ん")}`, {
        method: "DELETE",
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
    expect(delJp.status).toBe(200);

    // Clean up remaining board entries for later tests
    for (const nm of ["夜桜ユウラ"]) {
      await adminRunsHandler(
        new Request(`http://localhost/api/admin-runs?username=${encodeURIComponent(nm)}`, {
          method: "DELETE",
          headers: { "x-admin-key": "test-secret-admin-key" },
        })
      );
    }
  });

  it("supports confirmed name changes, keeps best score, and keeps admin deletes owner-consistent", async () => {
    const seed = 4242;
    const ip = "10.0.0.3";
    const ownerR = createPlayerKey();
    const ownerX = createPlayerKey();
    const inputsLow: InputEvent[] = [];
    const inputsHigh: InputEvent[] = [[50, "R"], [90, "U"], [135, "L"], [185, "U"]];
    const lowSim = replayInputs(seed, inputsLow);
    const highSim = replayInputs(seed, inputsHigh);
    expect(lowSim.valid).toBe(true);
    expect(highSim.valid).toBe(true);
    expect(highSim.score).toBeGreaterThan(lowSim.score);

    const tok1 = makeBackdatedToken("sess-rn-1", seed, lowSim.totalTicks);
    const res1 = await submitHandler(submitRequest(tok1, "OldName", inputsLow, ownerR, { ip }));
    expect(res1.status).toBe(200);
    const d1 = (await res1.json()) as { publicTag: string };
    expect(d1.publicTag).toMatch(/^[A-Z2-9]{4}$/);

    // Rename without confirm -> 409 NAME_CHANGE_REQUIRED, token stays usable
    const tok2 = makeBackdatedToken("sess-rn-2", seed, highSim.totalTicks);
    const noConfirmRes = await submitHandler(submitRequest(tok2, "NewName", inputsHigh, ownerR, { ip }));
    expect(noConfirmRes.status).toBe(409);
    const noConfirm = (await noConfirmRes.json()) as {
      code: string;
      error: string;
      currentName: string;
      currentScore: number;
    };
    expect(noConfirm.code).toBe("NAME_CHANGE_REQUIRED");
    expect(noConfirm.currentName).toBe(`OldName#${d1.publicTag}`);
    expect(noConfirm.currentScore).toBe(lowSim.score);
    expect(noConfirm.error).toContain("NewName");

    // Confirming with a higher score renames and upgrades the entry
    const confirmUpRes = await submitHandler(
      submitRequest(tok2, "NewName", inputsHigh, ownerR, { ip, confirmRename: true })
    );
    expect(confirmUpRes.status).toBe(200);
    const confirmUp = (await confirmUpRes.json()) as {
      username: string;
      publicTag: string;
      bestScore: number;
      improved: boolean;
    };
    expect(confirmUp.username).toBe("NewName");
    expect(confirmUp.publicTag).toBe(d1.publicTag);
    expect(confirmUp.bestScore).toBe(highSim.score);
    expect(confirmUp.improved).toBe(true);

    // Old name is freed immediately and claimable by another player
    const tokX = makeBackdatedToken("sess-rn-x", seed, lowSim.totalTicks);
    const claimOld = await submitHandler(submitRequest(tokX, "OldName", inputsLow, ownerX, { ip }));
    expect(claimOld.status).toBe(200);

    // Confirming with a lower score renames but keeps the player's best score
    const tok3 = makeBackdatedToken("sess-rn-3", seed, lowSim.totalTicks);
    const preConfirmRes = await submitHandler(submitRequest(tok3, "ThirdName", inputsLow, ownerR, { ip }));
    expect(preConfirmRes.status).toBe(409);
    const confirmDownRes = await submitHandler(
      submitRequest(tok3, "ThirdName", inputsLow, ownerR, { ip, confirmRename: true })
    );
    expect(confirmDownRes.status).toBe(200);
    const confirmDown = (await confirmDownRes.json()) as {
      username: string;
      bestScore: number;
      improved: boolean;
    };
    expect(confirmDown.username).toBe("ThirdName");
    expect(confirmDown.bestScore).toBe(highSim.score);
    expect(confirmDown.improved).toBe(false);

    // Board shows one entry per owner under the new name
    const lbRes = await leaderboardHandler(
      new Request("http://localhost/api/leaderboard", { headers: { "x-forwarded-for": ip } })
    );
    const lb = (await lbRes.json()) as {
      entries: Array<{ username: string; publicTag: string; score: number }>;
    };
    const mine = lb.entries.filter((e) => e.publicTag === d1.publicTag);
    expect(mine).toHaveLength(1);
    expect(mine[0].username).toBe("ThirdName");
    expect(mine[0].score).toBe(highSim.score);
    expect(lb.entries.some((e) => e.username === "NewName")).toBe(false);

    // Target name owned by someone else -> plain taken error (no rename prompt)
    const tok4 = makeBackdatedToken("sess-rn-4", seed, highSim.totalTicks);
    const takenRes = await submitHandler(submitRequest(tok4, "OldName", inputsHigh, ownerR, { ip }));
    expect(takenRes.status).toBe(409);
    const takenBody = (await takenRes.json()) as { error: string; code?: string };
    expect(takenBody.code).toBeUndefined();
    expect(takenBody.error).toContain("already registered");

    // Admin delete of the run backing the renamed entry reverts to next-best owner run under the current name
    const adminRes = await adminRunsHandler(
      new Request("http://localhost/api/admin-runs", {
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
    expect(adminRes.status).toBe(200);
    const adminData = (await adminRes.json()) as {
      entries: Array<{ runId: string; username: string; publicTag: string; score: number }>;
    };
    const thirdRow = adminData.entries.find((e) => e.username === "ThirdName")!;
    expect(thirdRow).toBeDefined();
    expect(thirdRow.score).toBe(highSim.score);

    const delBest = await adminRunsHandler(
      new Request(`http://localhost/api/admin-runs?runId=${thirdRow.runId}`, {
        method: "DELETE",
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
    expect(delBest.status).toBe(200);
    const delBestBody = (await delBest.json()) as { revertedToScore: number | null };
    expect(delBestBody.revertedToScore).toBe(lowSim.score);

    const lbAfterRevertRes = await leaderboardHandler(
      new Request("http://localhost/api/leaderboard", { headers: { "x-forwarded-for": ip } })
    );
    const lbAfterRevert = (await lbAfterRevertRes.json()) as {
      entries: Array<{ username: string; publicTag: string; score: number }>;
    };
    const reverted = lbAfterRevert.entries.filter((e) => e.publicTag === d1.publicTag);
    expect(reverted).toHaveLength(1);
    expect(reverted[0].username).toBe("ThirdName");
    expect(reverted[0].score).toBe(lowSim.score);

    // Admin user delete removes every run belonging to the owner even across old names
    const delUser = await adminRunsHandler(
      new Request(`http://localhost/api/admin-runs?username=${encodeURIComponent("ThirdName")}`, {
        method: "DELETE",
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
    expect(delUser.status).toBe(200);
    const delUserBody = (await delUser.json()) as { deletedRuns: number };
    expect(delUserBody.deletedRuns).toBe(2);

    const lbEndRes = await leaderboardHandler(
      new Request("http://localhost/api/leaderboard", { headers: { "x-forwarded-for": ip } })
    );
    const lbEnd = (await lbEndRes.json()) as { entries: Array<{ username: string }> };
    expect(lbEnd.entries.some((e) => e.username === "ThirdName")).toBe(false);
    expect(lbEnd.entries.some((e) => e.username === "OldName")).toBe(true);

    // Clean up the other player's entry
    await adminRunsHandler(
      new Request("http://localhost/api/admin-runs?username=OldName", {
        method: "DELETE",
        headers: { "x-admin-key": "test-secret-admin-key" },
      })
    );
  });

  it("rate limits repeated submissions per IP", async () => {
    const seed = 31337;
    const ip = "10.0.0.99";
    const owner = createPlayerKey();
    const inputs: InputEvent[] = [];
    const sim = replayInputs(seed, inputs);
    expect(sim.valid).toBe(true);

    let lastStatus = 0;
    for (let i = 0; i < 21; i++) {
      const token = makeBackdatedToken(`sess-rl-${i}`, seed, sim.totalTicks);
      const res = await submitHandler(submitRequest(token, "RateTester", inputs, owner, { ip }));
      lastStatus = res.status;
      if (i < 20) expect(res.status).toBe(200);
    }
    expect(lastStatus).toBe(429);
  });
});
