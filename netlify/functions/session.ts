import type { Config, Context } from "@netlify/functions";
import { getDb } from "./_lib/db";
import { allowRequest, RATE_LIMITS, RATE_LIMIT_MESSAGE, RATE_WINDOW_MS } from "./_lib/rateLimit";
import {
  buildPlayerCookie,
  createPlayerKey,
  createSessionPayload,
  getClientIp,
  getPlayerCookieKey,
  hashIp,
  jsonResponse,
  signSessionToken,
} from "./_lib/security";

export default async function handler(req: Request, context?: Partial<Context>): Promise<Response> {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const db = await getDb();
    const ipHash = hashIp(getClientIp(req, context?.ip));
    if (!(await allowRequest(db, `session:ip:${ipHash}`, RATE_LIMITS.sessionPerIp, RATE_WINDOW_MS))) {
      return jsonResponse({ error: RATE_LIMIT_MESSAGE }, 429);
    }

    const payload = createSessionPayload();
    const token = signSessionToken(payload);
    const headers: Record<string, string> = {};
    if (!getPlayerCookieKey(req)) {
      headers["set-cookie"] = buildPlayerCookie(createPlayerKey());
    }
    return jsonResponse(
      {
        sessionId: payload.sessionId,
        seed: payload.seed,
        startedAt: payload.startedAt,
        token,
      },
      200,
      headers
    );
  } catch (err) {
    console.error("[api/session]", err);
    return jsonResponse({ error: "Failed to initialize game session" }, 500);
  }
}

export const config: Config = {
  path: "/api/session",
};
