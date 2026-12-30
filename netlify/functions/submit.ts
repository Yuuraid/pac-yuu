import { randomUUID } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { LOGIC_TPS } from "../../src/shared/constants";
import { replayInputs, validateInputEvents } from "../../src/shared/engine";
import { getDb } from "./_lib/db";
import { allowRequest, RATE_LIMITS, RATE_LIMIT_MESSAGE, RATE_WINDOW_MS } from "./_lib/rateLimit";
import {
  buildPlayerCookie,
  createPlayerKey,
  getClientIp,
  getPlayerCookieKey,
  hashIp,
  hashPlayerKey,
  jsonResponse,
  publicTagFromOwnerHash,
  validateUsername,
  verifySessionToken,
} from "./_lib/security";

const MAX_SESSION_AGE_MS = 3 * 60 * 60 * 1000; // 3 hours
const MIN_TIMING_GRACE_MS = 8000; // allowance for network roundtrip & browser/OS timer drift

interface SubmitBody {
  token?: unknown;
  username?: unknown;
  inputs?: unknown;
  confirmRename?: unknown;
}

export default async function handler(req: Request, context?: Partial<Context>): Promise<Response> {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  let body: SubmitBody;
  try {
    body = (await req.json()) as SubmitBody;
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const userCheck = validateUsername(body.username);
  if (!userCheck.ok) {
    return jsonResponse({ error: userCheck.reason }, 400);
  }

  const session = verifySessionToken(body.token);
  if (!session) {
    return jsonResponse({ error: "Invalid or expired game session token" }, 401);
  }

  const now = Date.now();
  const elapsedMs = now - session.startedAt;
  if (elapsedMs < 0 || elapsedMs > MAX_SESSION_AGE_MS) {
    return jsonResponse({ error: "Session expired" }, 401);
  }

  const inputCheck = validateInputEvents(body.inputs);
  if (!inputCheck.ok) {
    return jsonResponse({ error: inputCheck.reason }, 400);
  }

  const cookieKey = getPlayerCookieKey(req);
  const playerKey = cookieKey ?? createPlayerKey();
  const ownerHash = hashPlayerKey(playerKey);
  const publicTag = publicTagFromOwnerHash(ownerHash);
  const ipHash = hashIp(getClientIp(req, context?.ip));
  const playerHeaders: Record<string, string> | undefined = cookieKey
    ? undefined
    : { "set-cookie": buildPlayerCookie(playerKey) };

  try {
    const db = await getDb();

    if (
      !(await allowRequest(db, `submit:ip:${ipHash}`, RATE_LIMITS.submitPerIp, RATE_WINDOW_MS)) ||
      !(await allowRequest(
        db,
        `submit:owner:${ownerHash}`,
        RATE_LIMITS.submitPerOwner,
        RATE_WINDOW_MS
      ))
    ) {
      return jsonResponse({ error: RATE_LIMIT_MESSAGE }, 429, playerHeaders);
    }

    // Reject duplicate submission of the same session token
    const existingSession = await db.execute({
      sql: "SELECT id FROM runs WHERE session_id = ? LIMIT 1",
      args: [session.sessionId],
    });
    if (existingSession.rows.length > 0) {
      return jsonResponse({ error: "This run has already been submitted" }, 409);
    }

    // Names are registered to one owner; legacy rows without an owner stay claimable
    const existingName = await db.execute({
      sql: "SELECT owner_hash, score FROM leaderboard WHERE username_norm = ? LIMIT 1",
      args: [userCheck.norm],
    });
    if (existingName.rows.length > 0) {
      const existingOwner = existingName.rows[0].owner_hash;
      if (existingOwner !== null && String(existingOwner) !== ownerHash) {
        return jsonResponse({ error: "That username is already registered. Pick another name." }, 409);
      }
    }

    // One leaderboard entry per player; switching names requires explicit confirmation
    const existingOwn = await db.execute({
      sql: `SELECT username, public_tag, score, level, run_id, updated_at
            FROM leaderboard
            WHERE owner_hash = ? AND username_norm != ? LIMIT 1`,
      args: [ownerHash, userCheck.norm],
    });
    const ownOther = existingOwn.rows.length > 0 ? existingOwn.rows[0] : null;
    if (ownOther && body.confirmRename !== true) {
      const heldLabel = `${String(ownOther.username)}#${String(ownOther.public_tag)}`;
      return jsonResponse(
        {
          error: `You previously submitted as ${heldLabel}. Change your registered name to ${userCheck.username}?`,
          code: "NAME_CHANGE_REQUIRED",
          currentName: heldLabel,
          currentScore: Number(ownOther.score),
        },
        409
      );
    }

    // Authoritative server-side deterministic replay
    const replay = replayInputs(session.seed, inputCheck.inputs);
    if (!replay.valid) {
      return jsonResponse({ error: replay.reason ?? "Replay verification failed" }, 400);
    }

    // Wall-clock anti-speedhack check (8s floor + 5% drift margin)
    const expectedMs = Math.floor((replay.totalTicks / LOGIC_TPS) * 1000);
    const allowedGraceMs = Math.max(MIN_TIMING_GRACE_MS, Math.floor(expectedMs * 0.05));
    if (elapsedMs + allowedGraceMs < expectedMs) {
      return jsonResponse({ error: "Run duration failed timing verification" }, 400);
    }

    const runId = randomUUID();
    const inputsJson = JSON.stringify(inputCheck.inputs);
    const isRename = ownOther !== null;

    const sameNameRow = existingName.rows.length > 0 ? existingName.rows[0] : null;
    const prevBest = ownOther
      ? Number(ownOther.score)
      : sameNameRow && sameNameRow.owner_hash !== null && String(sameNameRow.owner_hash) === ownerHash
        ? Number(sameNameRow.score)
        : null;

    // A lower-scoring run under a new name just renames the player's existing entry
    const keepOldBest = ownOther !== null && replay.score <= Number(ownOther.score);
    const finalScore = keepOldBest ? Number(ownOther!.score) : replay.score;
    const finalLevel = keepOldBest ? Number(ownOther!.level) : replay.level;
    const finalRunId = keepOldBest ? String(ownOther!.run_id) : runId;
    const finalUpdatedAt = keepOldBest ? Number(ownOther!.updated_at) : now;

    const statements = [
      {
        sql: `INSERT INTO runs (
          id, session_id, username, username_norm, owner_hash, score, level, total_ticks,
          ghosts_eaten, fruits_eaten, seed, inputs_json, ip_hash, elapsed_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          runId,
          session.sessionId,
          userCheck.username,
          userCheck.norm,
          ownerHash,
          replay.score,
          replay.level,
          replay.totalTicks,
          replay.ghostsEaten,
          replay.fruitsEaten,
          session.seed,
          inputsJson,
          ipHash,
          elapsedMs,
          now,
        ],
      },
    ];

    if (isRename) {
      statements.push({
        sql: "DELETE FROM leaderboard WHERE owner_hash = ? AND username_norm != ?",
        args: [ownerHash, userCheck.norm],
      });
    }

    statements.push({
      sql: `INSERT INTO leaderboard (username_norm, username, public_tag, owner_hash, score, level, run_id, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(username_norm) DO UPDATE SET
          username = excluded.username,
          public_tag = excluded.public_tag,
          owner_hash = excluded.owner_hash,
          score = excluded.score,
          level = excluded.level,
          run_id = excluded.run_id,
          updated_at = excluded.updated_at
        WHERE (leaderboard.owner_hash = excluded.owner_hash AND excluded.score > leaderboard.score)
           OR leaderboard.owner_hash IS NULL`,
      args: [
        userCheck.norm,
        userCheck.username,
        publicTag,
        ownerHash,
        finalScore,
        finalLevel,
        finalRunId,
        finalUpdatedAt,
      ],
    });

    await db.batch(statements, "write");

    const updatedRes = await db.execute({
      sql: "SELECT owner_hash, public_tag, score, level, updated_at FROM leaderboard WHERE username_norm = ? LIMIT 1",
      args: [userCheck.norm],
    });
    if (updatedRes.rows.length === 0 || String(updatedRes.rows[0].owner_hash) !== ownerHash) {
      return jsonResponse({ error: "That username is already registered. Pick another name." }, 409);
    }
    const bestScore = Number(updatedRes.rows[0].score);
    const bestLevel = Number(updatedRes.rows[0].level);
    const updatedAt = Number(updatedRes.rows[0].updated_at);

    const rankRes = await db.execute({
      sql: `SELECT COUNT(*) + 1 AS rank FROM leaderboard
        WHERE owner_hash IS NOT NULL AND (
          score > ? OR (score = ? AND (updated_at < ? OR (updated_at = ? AND username_norm < ?)))
        )`,
      args: [bestScore, bestScore, updatedAt, updatedAt, userCheck.norm],
    });
    const rank = Number(rankRes.rows[0].rank);

    return jsonResponse(
      {
        ok: true,
        runId,
        username: userCheck.username,
        publicTag,
        verifiedScore: replay.score,
        bestScore,
        bestLevel,
        improved: prevBest === null || replay.score > prevBest,
        level: replay.level,
        rank,
      },
      200,
      playerHeaders
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("UNIQUE") && msg.includes("session_id")) {
      return jsonResponse({ error: "This run has already been submitted" }, 409);
    }
    if (msg.includes("UNIQUE") && msg.includes("username_norm")) {
      return jsonResponse({ error: "That username is already registered. Pick another name." }, 409);
    }
    if (msg.includes("UNIQUE") && msg.includes("owner_hash")) {
      return jsonResponse({ error: "You already hold a leaderboard entry" }, 409);
    }
    console.error("[api/submit]", err);
    return jsonResponse({ error: "Failed to verify and save score" }, 500);
  }
}

export const config: Config = {
  path: "/api/submit",
};
