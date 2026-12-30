import type { Config } from "@netlify/functions";
import { getDb } from "./_lib/db";
import { getPlayerCookieKey, hashPlayerKey, jsonResponse } from "./_lib/security";

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const db = await getDb();
    const res = await db.execute(
      `SELECT username, public_tag, score, level, updated_at
       FROM leaderboard
       WHERE owner_hash IS NOT NULL
       ORDER BY score DESC, updated_at ASC
       LIMIT 25`
    );

    const entries = res.rows.map((row, idx) => ({
      rank: idx + 1,
      username: String(row.username),
      publicTag: row.public_tag ? String(row.public_tag) : "",
      score: Number(row.score),
      level: Number(row.level),
      updatedAt: Number(row.updated_at),
    }));

    const playerKey = getPlayerCookieKey(req);
    let me: {
      rank: number;
      username: string;
      publicTag: string;
      score: number;
      level: number;
      updatedAt: number;
    } | null = null;
    if (playerKey) {
      const mine = await db.execute({
        sql: `SELECT username, public_tag, score, level, updated_at
              FROM leaderboard
              WHERE owner_hash = ? LIMIT 1`,
        args: [hashPlayerKey(playerKey)],
      });
      if (mine.rows.length > 0) {
        const row = mine.rows[0];
        const score = Number(row.score);
        const updatedAt = Number(row.updated_at);
        const rankRes = await db.execute({
          sql: `SELECT COUNT(*) + 1 AS rank FROM leaderboard
                WHERE owner_hash IS NOT NULL AND (score > ? OR (score = ? AND updated_at < ?))`,
          args: [score, score, updatedAt],
        });
        me = {
          rank: Number(rankRes.rows[0].rank),
          username: String(row.username),
          publicTag: row.public_tag ? String(row.public_tag) : "",
          score,
          level: Number(row.level),
          updatedAt,
        };
      }
    }

    return jsonResponse({ entries, me });
  } catch (err) {
    console.error("[api/leaderboard]", err);
    return jsonResponse({ error: "Failed to load leaderboard" }, 500);
  }
}

export const config: Config = {
  path: "/api/leaderboard",
};
