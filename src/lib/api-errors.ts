const SAFE_PATTERNS: RegExp[] = [
  /Authentication required/i,
  /Unauthorized/i,
  /Only (authorized|billing|hospital administrators|admin)/i,
  /Department restriction/i,
  /Admission not found/i,
  /Charges can only be posted/i,
  /Service not found/i,
  /Quantity must be/i,
  /requires patient cost acknowledgement/i,
  /Procedure estimate/i,
  /No acknowledgement found/i,
  /already been reversed/i,
  /already been used/i,
  /Only CHARGE events/i,
  /A clear reason/i,
  /Adjustment/i,
  /Deposit/i,
  /Refund/i,
  /Idempotency key/i,
  /Emergency override requires/i,
  /already exists/i,
  /Department assignment is mandatory/i,
];

/**
 * Sanitizes database/server errors so raw PostgreSQL internals (constraint names,
 * SQLSTATE codes, table/column names) are never leaked to the browser.
 */
export function safeApiError(err: unknown, fallback: string): string {
  const raw =
    typeof err === "string"
      ? err
      : err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string"
      ? (err as { message: string }).message
      : "";

  if (!raw) return fallback;
  if (SAFE_PATTERNS.some((re) => re.test(raw))) {
    return raw;
  }
  return fallback;
}
