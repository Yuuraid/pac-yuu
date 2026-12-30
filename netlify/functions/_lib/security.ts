import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

export interface SessionPayload {
  sessionId: string;
  seed: number;
  startedAt: number;
}

const PLAYER_COOKIE_NAME = "pacyuu_player";
const PLAYER_KEY_RE = /^[A-Za-z0-9_-]{32}$/;
const TAG_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

// Allows Latin alphanumeric, _, -, ., plus Japanese Hiragana, Katakana (full/half), Kanji, and 々/ー/・
const USERNAME_RE = /^[a-zA-Z0-9_.\-\u3005\u3040-\u309F\u30A0-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uFF65-\uFF9F]{1,20}$/;

export function normalizeUsernameKey(raw: string): string {
  return raw.trim().normalize("NFKC").toLowerCase();
}

export function createPlayerKey(): string {
  return randomBytes(24).toString("base64url");
}

export function isValidPlayerKey(raw: string | null): raw is string {
  return typeof raw === "string" && PLAYER_KEY_RE.test(raw);
}

export function hashPlayerKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function publicTagFromOwnerHash(ownerHash: string): string {
  const bytes = Buffer.from(ownerHash, "hex");
  let tag = "";
  for (let i = 0; i < 4; i++) {
    tag += TAG_ALPHABET[bytes[i] % TAG_ALPHABET.length];
  }
  return tag;
}

export function getPlayerCookieKey(req: Request): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== PLAYER_COOKIE_NAME) continue;
    const value = decodeURIComponent(part.slice(eq + 1).trim());
    return isValidPlayerKey(value) ? value : null;
  }
  return null;
}

export function buildPlayerCookie(key: string): string {
  const attrs = [
    `${PLAYER_COOKIE_NAME}=${encodeURIComponent(key)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=31536000",
  ];
  if (isProduction()) attrs.push("Secure");
  return attrs.join("; ");
}

function isProduction(): boolean {
  return process.env.NETLIFY === "true" || process.env.NODE_ENV === "production";
}

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (isProduction()) {
    throw new Error("SESSION_SECRET environment variable must be set (min 16 chars) in production");
  }
  return "pacyuu-dev-only-session-secret-not-for-prod";
}

function getIpSalt(): string {
  const salt = process.env.IP_HASH_SALT;
  if (salt && salt.length >= 16) return salt;
  if (isProduction()) {
    throw new Error("IP_HASH_SALT environment variable must be set (min 16 chars) in production");
  }
  return salt || "pacyuu-dev-ip-salt";
}

export function createSessionPayload(): SessionPayload {
  const seed = randomBytes(4).readUInt32BE(0) || 1;
  return {
    sessionId: randomUUID(),
    seed,
    startedAt: Date.now(),
  };
}

export function signSessionToken(payload: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", getSessionSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifySessionToken(token: unknown): SessionPayload | null {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = createHmac("sha256", getSessionSecret()).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<SessionPayload>;
    if (
      typeof parsed.sessionId !== "string" ||
      parsed.sessionId.length < 8 ||
      typeof parsed.seed !== "number" ||
      !Number.isInteger(parsed.seed) ||
      typeof parsed.startedAt !== "number" ||
      !Number.isFinite(parsed.startedAt)
    ) {
      return null;
    }
    return {
      sessionId: parsed.sessionId,
      seed: parsed.seed >>> 0,
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

export function hashIp(rawIp: string | undefined): string {
  const ip = (rawIp || "unknown").split(",")[0].trim();
  return createHash("sha256").update(`${getIpSalt()}:${ip}`).digest("hex").slice(0, 16);
}

export function getClientIp(req: Request, contextIp?: string): string {
  return (
    req.headers.get("x-nf-client-connection-ip") ||
    req.headers.get("x-forwarded-for") ||
    contextIp ||
    "unknown"
  );
}

export function verifyAdminKey(req: Request): boolean {
  const configured = process.env.ADMIN_KEY;
  const expected = configured && configured.length >= 8
    ? configured
    : isProduction()
      ? null
      : "dev-admin-key";

  if (!expected) return false;

  const supplied = req.headers.get("x-admin-key") || "";
  if (!supplied) return false;

  const a = Buffer.from(supplied, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function validateUsername(
  raw: unknown
): { ok: true; username: string; norm: string } | { ok: false; reason: string } {
  if (typeof raw !== "string") {
    return { ok: false, reason: "Username is required" };
  }
  const trimmed = raw.trim().normalize("NFC");
  if (!USERNAME_RE.test(trimmed)) {
    return {
      ok: false,
      reason: "Username must be 1-20 characters (letters, numbers, Japanese, _, -, or .)",
    };
  }
  return { ok: true, username: trimmed, norm: normalizeUsernameKey(trimmed) };
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  const res = new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.headers.set(k, v);
    }
  }
  return res;
}
