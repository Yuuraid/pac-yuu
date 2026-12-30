import type { Config, Context } from "@netlify/functions";
import { getDb } from "./_lib/db";
import { allowRequest, RATE_LIMITS, RATE_LIMIT_MESSAGE, RATE_WINDOW_MS } from "./_lib/rateLimit";
import {
  getClientIp,
  getPlayerCookieKey,
  hashIp,
  hashPlayerKey,
  jsonResponse,
} from "./_lib/security";

export default async function handler(req: Request, context?: Partial<Context>): Promise<Response> {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const db = await getDb();
    const ipHash = hashIp(getClientIp(req, context?.ip));
    if (!(await allowRequest(db, `leaderboard:ip:${ipHash}`, RATE_LIMITS.leaderboardPerIp, RATE_WINDOW_MS))) {
      return jsonResponse({ error: RATE_LIMIT_MESSAGE }, 429);
    }

    const res = await db.execute(
      `SELECT username, public_tag, score, level, updated_at
       FROM leaderboard
       WHERE owner_hash IS NOT NULL
       ORDER BY score DESC, updated_at ASC, username_norm ASC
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
        sql: `SELECT username, username_norm, public_tag, score, level, updated_at
              FROM leaderboard
              WHERE owner_hash = ? LIMIT 1`,
        args: [hashPlayerKey(playerKey)],
      });
      if (mine.rows.length > 0) {
        const row = mine.rows[0];
        const score = Number(row.score);
        const updatedAt = Number(row.updated_at);
        const norm = String(row.username_norm);
        const rankRes = await db.execute({
          sql: `SELECT COUNT(*) + 1 AS rank FROM leaderboard
                WHERE owner_hash IS NOT NULL AND (
                  score > ? OR (score = ? AND (updated_at < ? OR (updated_at = ? AND username_norm < ?)))
                )`,
          args: [score, score, updatedAt, updatedAt, norm],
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
