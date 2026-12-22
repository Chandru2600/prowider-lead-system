import crypto from "crypto";

export const WEBHOOK_SIGNATURE_HEADER = "x-webhook-signature";
export const SESSION_COOKIE_NAME = "prowider_admin_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

export function getWebhookSecret(): string {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) {
    throw new Error("WEBHOOK_SECRET environment variable is not configured.");
  }
  return secret;
}

export function getTestToolsPassword(): string {
  const pw = process.env.TEST_TOOLS_PASSWORD;
  if (!pw) {
    throw new Error("TEST_TOOLS_PASSWORD environment variable is not configured.");
  }
  return pw;
}

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (secret) return secret;
  // Derive from TEST_TOOLS_PASSWORD only if SESSION_SECRET is unset.
  const pw = process.env.TEST_TOOLS_PASSWORD;
  if (!pw) {
    throw new Error("SESSION_SECRET or TEST_TOOLS_PASSWORD must be configured.");
  }
  return crypto.createHash("sha256").update(`session:${pw}`).digest("hex");
}

export function computeWebhookSignature(rawBody: string, secret?: string): string {
  const key = secret ?? getWebhookSecret();
  return crypto.createHmac("sha256", key).update(rawBody, "utf8").digest("hex");
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret?: string
): boolean {
  if (!signatureHeader || typeof signatureHeader !== "string") return false;
  const normalized = signatureHeader.trim().replace(/^sha256=/i, "");
  if (!/^[a-fA-F0-9]{64}$/.test(normalized)) return false;

  const expectedHex = computeWebhookSignature(rawBody, secret);
  const actualBuf = Buffer.from(normalized.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "hex");

  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function verifyAdminPassword(candidate: string): boolean {
  let expected: string;
  try {
    expected = getTestToolsPassword();
  } catch {
    return false;
  }
  const a = Buffer.from(crypto.createHash("sha256").update(candidate).digest());
  const b = Buffer.from(crypto.createHash("sha256").update(expected).digest());
  return crypto.timingSafeEqual(a, b);
}

export function createSessionToken(): string {
  const payload = {
    role: "admin",
    exp: Date.now() + SESSION_TTL_MS,
    nonce: crypto.randomBytes(12).toString("hex"),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return false;

  let secret: string;
  try {
    secret = getSessionSecret();
  } catch {
    return false;
  }

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as { role?: string; exp?: number };
    return payload.role === "admin" && typeof payload.exp === "number" && payload.exp > Date.now();
  } catch {
    return false;
  }
}
