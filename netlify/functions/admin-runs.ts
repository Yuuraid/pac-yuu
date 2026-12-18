import type { Config } from "@netlify/functions";
import { getDb } from "./_lib/db";
import { jsonResponse, normalizeUsernameKey, verifyAdminKey } from "./_lib/security";

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "GET" && req.method !== "DELETE") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }
  if (!verifyAdminKey(req)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  try {
    const db = await getDb();

    if (req.method === "DELETE") {
      const url = new URL(req.url);
      const runId = url.searchParams.get("runId")?.trim();
      const username = url.searchParams.get("username")?.trim();

      if (!runId && !username) {
        return jsonResponse({ error: "Provide runId or username query parameter" }, 400);
      }

      if (username) {
        const norm = normalizeUsernameKey(username);
        const delRuns = await db.execute({
          sql: "DELETE FROM runs WHERE username_norm = ?",
          args: [norm],
        });
        await db.execute({
          sql: "DELETE FROM leaderboard WHERE username_norm = ?",
          args: [norm],
        });
        return jsonResponse({
          ok: true,
          mode: "user",
          usernameNorm: norm,
          deletedRuns: delRuns.rowsAffected,
          revertedToScore: null,
        });
      }

      // Single-run delete: remove run, then fall back leaderboard to next-highest verified run
      const found = await db.execute({
        sql: "SELECT username_norm FROM runs WHERE id = ? LIMIT 1",
        args: [runId!],
      });
      if (found.rows.length === 0) {
        return jsonResponse({ error: "Run not found" }, 404);
      }

      const norm = String(found.rows[0].username_norm);
      await db.execute({
        sql: "DELETE FROM runs WHERE id = ?",
        args: [runId!],
      });

      const nextBest = await db.execute({
        sql: `SELECT id, username, score, level, created_at
              FROM runs
              WHERE username_norm = ?
              ORDER BY score DESC, created_at ASC
              LIMIT 1`,
        args: [norm],
      });

      if (nextBest.rows.length === 0) {
        await db.execute({
          sql: "DELETE FROM leaderboard WHERE username_norm = ?",
          args: [norm],
        });
        return jsonResponse({
          ok: true,
          mode: "run",
          usernameNorm: norm,
          deletedRuns: 1,
          revertedToScore: null,
        });
      }

      const row = nextBest.rows[0];
      await db.execute({
        sql: `INSERT INTO leaderboard (username_norm, username, score, level, run_id, updated_at)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(username_norm) DO UPDATE SET
                username = excluded.username,
                score = excluded.score,
                level = excluded.level,
                run_id = excluded.run_id,
                updated_at = excluded.updated_at`,
        args: [
          norm,
          String(row.username),
          Number(row.score),
          Number(row.level),
          String(row.id),
          Number(row.created_at),
        ],
      });

      return jsonResponse({
        ok: true,
        mode: "run",
        usernameNorm: norm,
        deletedRuns: 1,
        revertedToScore: Number(row.score),
      });
    }

    const res = await db.execute(
      `SELECT l.username, l.score, l.level, l.run_id, l.updated_at,
              r.total_ticks, r.elapsed_ms, r.ghosts_eaten, r.fruits_eaten, r.ip_hash, r.created_at
       FROM leaderboard l
       JOIN runs r ON r.id = l.run_id
       ORDER BY l.score DESC, l.updated_at ASC
       LIMIT 30`
    );

    const entries = res.rows.map((row, idx) => ({
      rank: idx + 1,
      runId: String(row.run_id),
      username: String(row.username),
      score: Number(row.score),
      level: Number(row.level),
      totalTicks: Number(row.total_ticks),
      elapsedMs: Number(row.elapsed_ms),
      ghostsEaten: Number(row.ghosts_eaten),
      fruitsEaten: Number(row.fruits_eaten),
      ipHash: String(row.ip_hash),
      createdAt: Number(row.created_at),
    }));

    return jsonResponse({ entries });
  } catch (err) {
    console.error("[api/admin-runs]", err);
    return jsonResponse({ error: "Failed to process admin audit request" }, 500);
  }
}

export const config: Config = {
  path: "/api/admin-runs",
};
