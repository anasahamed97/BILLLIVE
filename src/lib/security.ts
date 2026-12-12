import crypto from "node:crypto";

function getTokenSecret(): string {
  const configured = process.env.BILLLIVE_TOKEN_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "BILLLIVE_TOKEN_SECRET must be set (min 16 characters) in production."
    );
  }
  return "billlive-local-dev-secret-change-in-production";
}

/**
 * Generate a high-entropy random token for QR access.
 * Raw token is returned ONCE in the QR URL. Only its hash is stored in PostgreSQL.
 */
export function generateQrToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  return { rawToken, tokenHash: hashToken(rawToken) };
}

export function hashToken(rawToken: string): string {
  return crypto.createHmac("sha256", getTokenSecret()).update(rawToken).digest("hex");
}

/**
 * Generate a 6-digit simulated OTP (clearly labelled DEMO in UI).
 */
export function generateSimulatedOtp(): { code: string; hash: string } {
  const num = crypto.randomInt(100000, 1000000);
  const code = String(num);
  return { code, hash: hashToken(`otp:${code}`) };
}

export function verifyOtpHash(code: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashToken(`otp:${code}`), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}
