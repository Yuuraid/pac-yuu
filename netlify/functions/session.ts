import type { Config } from "@netlify/functions";
import {
  buildPlayerCookie,
  createPlayerKey,
  createSessionPayload,
  getPlayerCookieKey,
  jsonResponse,
  signSessionToken,
} from "./_lib/security";

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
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
