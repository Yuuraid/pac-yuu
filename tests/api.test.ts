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
  playerKey?: string
): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (playerKey) headers.cookie = cookieFor(playerKey);
  return new Request("http://localhost/api/submit", {
    method: "POST",
    headers,
    body: JSON.stringify({ token, username, inputs }),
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

    // 6. Same owner cannot hold a second leaderboard entry under a different name
    const tokenOwn = makeBackdatedToken("sess-valid-3", seed, lowSim.totalTicks);
    const secondNameRes = await submitHandler(submitRequest(tokenOwn, "OtherName", inputsLow, ownerA));
    expect(secondNameRes.status).toBe(409);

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
  });
});
