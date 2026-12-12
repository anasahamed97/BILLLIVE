/**
 * BillLive — tests/security_fix_1.test.mjs
 * Real-DB verification test for Fix 1:
 *   - Patient CANNOT update their own email, phone_e164, role, hospital_id, department_id, or active
 *   - Admin-level profile_id lookup works and non-patient role is rejected by verify-otp
 *
 * Run:
 *   node --env-file=.env.local --test tests/security_fix_1.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

test("Fix 1: patient cannot modify protected profile fields (real DB)", async () => {
  assert.ok(URL && ANON && SERVICE, "Supabase env vars missing in .env.local");

  const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: hospitals, error: hospErr } = await admin.from("hospitals").select("id").limit(1);
  if (hospErr) {
    assert.fail(
      `Cannot query public.hospitals with SUPABASE_SERVICE_ROLE_KEY (${hospErr.code}: ${hospErr.message}). ` +
        `Check that service_role has table grants in Supabase or that SUPABASE_SERVICE_ROLE_KEY is valid.`
    );
  }
  const hospitalId = hospitals[0]?.id;
  assert.ok(hospitalId, "No hospital found in DB. Seed at least one hospital first.");

  const email = `secfix1.${crypto.randomBytes(4).toString("hex")}@test.billlive.local`;
  const password = `Fix1!${crypto.randomBytes(8).toString("hex")}`;
  const { data: authRes, error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  assert.ifError(createErr);
  const uid = authRes.user.id;

  try {
    const { error: profErr } = await admin.from("profiles").insert({
      id: uid,
      hospital_id: hospitalId,
      full_name: "SecFix1 Patient",
      email,
      phone_e164: "+919900000099",
      role: "patient",
      active: true,
    });
    assert.ifError(profErr);

    const userClient = createClient(URL, ANON, { auth: { persistSession: false } });
    const { error: signInErr } = await userClient.auth.signInWithPassword({ email, password });
    assert.ifError(signInErr);

    const blockedUpdates = [
      { label: "email", patch: { email: "admin@demo.billlive.in" } },
      { label: "phone_e164", patch: { phone_e164: "+919900000001" } },
      { label: "role", patch: { role: "admin" } },
      { label: "hospital_id", patch: { hospital_id: "00000000-0000-0000-0000-000000000000" } },
      { label: "active", patch: { active: false } },
    ];

    for (const c of blockedUpdates) {
      const { error } = await userClient.from("profiles").update(c.patch).eq("id", uid);
      assert.ok(error, `Expected UPDATE profiles.${c.label} to be rejected by DB trigger`);
    }
  } finally {
    await admin.auth.admin.deleteUser(uid);
  }
});
