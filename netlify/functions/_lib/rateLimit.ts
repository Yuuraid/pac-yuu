import type { Client } from "@libsql/client";

/**
 * Fixed-window limiter backed by Turso/libSQL.
 * Returns true when the call is allowed, false once the window budget is spent.
 */
export async function allowRequest(
  db: Client,
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now()
): Promise<boolean> {
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const res = await db.execute({
    sql: `INSERT INTO rate_limits (key, window_start, count)
          VALUES (?, ?, 1)
          ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1
          RETURNING count`,
    args: [key, windowStart],
  });
  const count = Number(res.rows[0]?.count ?? 1);
  if (count === 1) {
    // Opportunistic cleanup of windows that can no longer be hit
    void db
      .execute({
        sql: "DELETE FROM rate_limits WHERE window_start < ?",
        args: [windowStart - windowMs],
      })
      .catch(() => undefined);
  }
  return count <= limit;
}

export const RATE_WINDOW_MS = 60_000;
export const RATE_LIMITS = {
  sessionPerIp: 30,
  submitPerIp: 20,
  submitPerOwner: 30,
  leaderboardPerIp: 120,
} as const;

export const RATE_LIMIT_MESSAGE = "Too many requests. Please wait a moment and try again.";
