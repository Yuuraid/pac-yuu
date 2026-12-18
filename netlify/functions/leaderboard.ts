import type { Config } from "@netlify/functions";
import { getDb } from "./_lib/db";
import { jsonResponse } from "./_lib/security";

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const db = await getDb();
    const res = await db.execute(
      `SELECT username, score, level, updated_at
       FROM leaderboard
       ORDER BY score DESC, updated_at ASC
       LIMIT 25`
    );

    const entries = res.rows.map((row, idx) => ({
      rank: idx + 1,
      username: String(row.username),
      score: Number(row.score),
      level: Number(row.level),
      updatedAt: Number(row.updated_at),
    }));

    return jsonResponse({ entries });
  } catch (err) {
    console.error("[api/leaderboard]", err);
    return jsonResponse({ error: "Failed to load leaderboard" }, 500);
  }
}

export const config: Config = {
  path: "/api/leaderboard",
};
