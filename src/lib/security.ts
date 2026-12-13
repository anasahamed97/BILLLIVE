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
