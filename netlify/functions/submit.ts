import { randomUUID } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { LOGIC_TPS } from "../../src/shared/constants";
import { replayInputs, validateInputEvents } from "../../src/shared/engine";
import { getDb } from "./_lib/db";
import {
  getClientIp,
  hashIp,
  jsonResponse,
  validateUsername,
  verifySessionToken,
} from "./_lib/security";

const MAX_SESSION_AGE_MS = 3 * 60 * 60 * 1000; // 3 hours
const MIN_TIMING_GRACE_MS = 8000; // allowance for network roundtrip & browser/OS timer drift

interface SubmitBody {
  token?: unknown;
  username?: unknown;
  inputs?: unknown;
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

  try {
    const db = await getDb();

    // Reject duplicate submission of the same session token
    const existingSession = await db.execute({
      sql: "SELECT id FROM runs WHERE session_id = ? LIMIT 1",
      args: [session.sessionId],
    });
    if (existingSession.rows.length > 0) {
      return jsonResponse({ error: "This run has already been submitted" }, 409);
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
    const ipHash = hashIp(getClientIp(req, context?.ip));
    const inputsJson = JSON.stringify(inputCheck.inputs);

    const prevBestRes = await db.execute({
      sql: "SELECT score FROM leaderboard WHERE username_norm = ? LIMIT 1",
      args: [userCheck.norm],
    });
    const prevBest = prevBestRes.rows.length > 0 ? Number(prevBestRes.rows[0].score) : null;

    await db.batch(
      [
        {
          sql: `INSERT INTO runs (
            id, session_id, username, username_norm, score, level, total_ticks,
            ghosts_eaten, fruits_eaten, seed, inputs_json, ip_hash, elapsed_ms, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            runId,
            session.sessionId,
            userCheck.username,
            userCheck.norm,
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
        {
          sql: `INSERT INTO leaderboard (username_norm, username, score, level, run_id, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(username_norm) DO UPDATE SET
              username = excluded.username,
              score = excluded.score,
              level = excluded.level,
              run_id = excluded.run_id,
              updated_at = excluded.updated_at
            WHERE excluded.score > leaderboard.score`,
          args: [userCheck.norm, userCheck.username, replay.score, replay.level, runId, now],
        },
      ],
      "write"
    );

    const updatedRes = await db.execute({
      sql: "SELECT score, updated_at FROM leaderboard WHERE username_norm = ? LIMIT 1",
      args: [userCheck.norm],
    });
    const bestScore = Number(updatedRes.rows[0].score);
    const updatedAt = Number(updatedRes.rows[0].updated_at);

    const rankRes = await db.execute({
      sql: `SELECT COUNT(*) + 1 AS rank FROM leaderboard
        WHERE score > ? OR (score = ? AND updated_at < ?)`,
      args: [bestScore, bestScore, updatedAt],
    });
    const rank = Number(rankRes.rows[0].rank);

    return jsonResponse({
      ok: true,
      runId,
      username: userCheck.username,
      verifiedScore: replay.score,
      bestScore,
      improved: prevBest === null || replay.score > prevBest,
      level: replay.level,
      rank,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("UNIQUE") && msg.includes("session_id")) {
      return jsonResponse({ error: "This run has already been submitted" }, 409);
    }
    console.error("[api/submit]", err);
    return jsonResponse({ error: "Failed to verify and save score" }, 500);
  }
}

export const config: Config = {
  path: "/api/submit",
};
