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
        const lbRes = await db.execute({
          sql: "SELECT owner_hash FROM leaderboard WHERE username_norm = ? LIMIT 1",
          args: [norm],
        });
        const owner =
          lbRes.rows.length > 0 && lbRes.rows[0].owner_hash !== null
            ? String(lbRes.rows[0].owner_hash)
            : null;

        let deletedRuns: number;
        if (owner) {
          const delRuns = await db.execute({
            sql: "DELETE FROM runs WHERE owner_hash = ? OR username_norm = ?",
            args: [owner, norm],
          });
          await db.execute({
            sql: "DELETE FROM leaderboard WHERE owner_hash = ? OR username_norm = ?",
            args: [owner, norm],
          });
          deletedRuns = delRuns.rowsAffected;
        } else {
          const delRuns = await db.execute({
            sql: "DELETE FROM runs WHERE username_norm = ?",
            args: [norm],
          });
          await db.execute({
            sql: "DELETE FROM leaderboard WHERE username_norm = ?",
            args: [norm],
          });
          deletedRuns = delRuns.rowsAffected;
        }

        return jsonResponse({
          ok: true,
          mode: "user",
          usernameNorm: norm,
          deletedRuns,
          revertedToScore: null,
        });
      }

      // Single-run delete: remove run, then fall back leaderboard to next-highest verified run
      const found = await db.execute({
        sql: "SELECT username_norm, owner_hash FROM runs WHERE id = ? LIMIT 1",
        args: [runId!],
      });
      if (found.rows.length === 0) {
        return jsonResponse({ error: "Run not found" }, 404);
      }

      const runNorm = String(found.rows[0].username_norm);
      const runOwner =
        found.rows[0].owner_hash !== null && found.rows[0].owner_hash !== undefined
          ? String(found.rows[0].owner_hash)
          : null;

      // Resolve the player's current entry (name may differ after a rename)
      const currentLbRes = runOwner
        ? await db.execute({
            sql: "SELECT username_norm, username, public_tag, owner_hash FROM leaderboard WHERE owner_hash = ? LIMIT 1",
            args: [runOwner],
          })
        : await db.execute({
            sql: "SELECT username_norm, username, public_tag, owner_hash FROM leaderboard WHERE username_norm = ? LIMIT 1",
            args: [runNorm],
          });
      const lb = currentLbRes.rows.length > 0 ? currentLbRes.rows[0] : null;
      const targetNorm = lb ? String(lb.username_norm) : runNorm;
      const currentTag = lb ? lb.public_tag : null;
      const currentOwner = lb && lb.owner_hash !== null ? String(lb.owner_hash) : runOwner;

      await db.execute({
        sql: "DELETE FROM runs WHERE id = ?",
        args: [runId!],
      });

      const nextBest = currentOwner
        ? await db.execute({
            sql: `SELECT id, username, score, level, created_at
                  FROM runs
                  WHERE owner_hash = ?
                  ORDER BY score DESC, created_at ASC
                  LIMIT 1`,
            args: [currentOwner],
          })
        : await db.execute({
            sql: `SELECT id, username, score, level, created_at
                  FROM runs
                  WHERE username_norm = ?
                  ORDER BY score DESC, created_at ASC
                  LIMIT 1`,
            args: [targetNorm],
          });

      if (nextBest.rows.length === 0) {
        if (currentOwner) {
          await db.execute({
            sql: "DELETE FROM leaderboard WHERE owner_hash = ? OR username_norm = ?",
            args: [currentOwner, targetNorm],
          });
        } else {
          await db.execute({
            sql: "DELETE FROM leaderboard WHERE username_norm = ?",
            args: [targetNorm],
          });
        }
        return jsonResponse({
          ok: true,
          mode: "run",
          usernameNorm: targetNorm,
          deletedRuns: 1,
          revertedToScore: null,
        });
      }

      const row = nextBest.rows[0];
      const targetUsername = lb ? String(lb.username) : String(row.username);
      await db.execute({
        sql: `INSERT INTO leaderboard (username_norm, username, public_tag, owner_hash, score, level, run_id, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(username_norm) DO UPDATE SET
                username = excluded.username,
                public_tag = excluded.public_tag,
                owner_hash = excluded.owner_hash,
                score = excluded.score,
                level = excluded.level,
                run_id = excluded.run_id,
                updated_at = excluded.updated_at`,
        args: [
          targetNorm,
          targetUsername,
          currentTag === null || currentTag === undefined ? null : String(currentTag),
          currentOwner,
          Number(row.score),
          Number(row.level),
          String(row.id),
          Number(row.created_at),
        ],
      });

      return jsonResponse({
        ok: true,
        mode: "run",
        usernameNorm: targetNorm,
        deletedRuns: 1,
        revertedToScore: Number(row.score),
      });
    }

    const res = await db.execute(
      `SELECT l.username, l.public_tag, l.score, l.level, l.run_id, l.updated_at,
              r.total_ticks, r.elapsed_ms, r.ghosts_eaten, r.fruits_eaten, r.ip_hash, r.created_at
       FROM leaderboard l
       JOIN runs r ON r.id = l.run_id
       ORDER BY l.score DESC, l.updated_at ASC, l.username_norm ASC
       LIMIT 30`
    );

    const entries = res.rows.map((row, idx) => ({
      rank: idx + 1,
      runId: String(row.run_id),
      username: String(row.username),
      publicTag: row.public_tag ? String(row.public_tag) : "",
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
