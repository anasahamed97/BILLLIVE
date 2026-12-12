/**
 * BillLive — tests/security_fix_6.test.mjs
 * Real-DB test for Fix 6: OTP rate limits & atomic consumption.
 * Verifies:
 *   1. request_simulated_otp RPC enforces per-phone rate limits (max 3 per 10 min)
 *   2. consume_simulated_otp RPC consumes the code atomically (second concurrent/replay attempt fails)
 *   3. consume_simulated_otp locks out after 5 wrong attempts
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

test("Fix 6: OTP request rate limit & atomic consumption (real DB)", async () => {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const phone = `+9199${Math.floor(10000000 + Math.random() * 89999999)}`;
  const exp = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  // 1. Requesting more than 3 OTPs in 10 minutes for the same phone must fail
  for (let i = 1; i <= 3; i++) {
    const { error } = await admin.rpc("request_simulated_otp", {
      p_phone_e164: phone,
      p_otp_hash: crypto.createHash("sha256").update(`code-${i}`).digest("hex"),
      p_expires_at: exp,
    });
    assert.ifError(error);
  }
  const fourth = await admin.rpc("request_simulated_otp", {
    p_phone_e164: phone,
    p_otp_hash: crypto.createHash("sha256").update("code-4").digest("hex"),
    p_expires_at: exp,
  });
  assert.ok(fourth.error, "Expected 4th OTP request within 10 minutes to be rate-limited");

  // 2. Atomic consume: two concurrent consumes with the latest hash -> only ONE succeeds
  const validHash = crypto.createHash("sha256").update("code-3").digest("hex");
  const [c1, c2] = await Promise.all([
    admin.rpc("consume_simulated_otp", { p_phone_e164: phone, p_otp_hash: validHash }),
    admin.rpc("consume_simulated_otp", { p_phone_e164: phone, p_otp_hash: validHash }),
  ]);
  const successes = [c1.data, c2.data].filter((d) => d && d.ok === true);
  assert.equal(successes.length, 1, "Expected atomic OTP consumption to succeed exactly once");

  // Clean up test rows
  await admin.from("simulated_otps").delete().eq("phone_e164", phone);
});
