import type { Config } from "@netlify/functions";
import { getDb } from "./_lib/db";
import { jsonResponse, verifyAdminKey } from "./_lib/security";

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }
  if (!verifyAdminKey(req)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const url = new URL(req.url);
  const id = url.searchParams.get("id")?.trim();
  if (!id) {
    return jsonResponse({ error: "Missing replay id" }, 400);
  }

  try {
    const db = await getDb();
    const res = await db.execute({
      sql: `SELECT id, username, score, level, seed, total_ticks, elapsed_ms,
                   ghosts_eaten, fruits_eaten, ip_hash, inputs_json, created_at
            FROM runs WHERE id = ? LIMIT 1`,
      args: [id],
    });

    if (res.rows.length === 0) {
      return jsonResponse({ error: "Replay not found" }, 404);
    }

    const row = res.rows[0];
    return jsonResponse({
      id: String(row.id),
      username: String(row.username),
      score: Number(row.score),
      level: Number(row.level),
      seed: Number(row.seed),
      totalTicks: Number(row.total_ticks),
      elapsedMs: Number(row.elapsed_ms),
      ghostsEaten: Number(row.ghosts_eaten),
      fruitsEaten: Number(row.fruits_eaten),
      ipHash: String(row.ip_hash),
      createdAt: Number(row.created_at),
      inputs: JSON.parse(String(row.inputs_json)),
    });
  } catch (err) {
    console.error("[api/replay]", err);
    return jsonResponse({ error: "Failed to fetch replay" }, 500);
  }
}

export const config: Config = {
  path: "/api/replay",
};
