/**
 * BillLive — tests/security_fix_4.test.mjs
 * Real-DB test for Fix 4: Idempotency key leak & payload mismatch.
 * Verifies:
 *   1. Patient (unauthorized role) CANNOT read a charge via idempotency key replay
 *   2. Reusing an idempotency key for a DIFFERENT operation (e.g. record_deposit reusing post_charge key) is rejected
 *   3. Reusing an idempotency key for a DIFFERENT payload (e.g. different quantity) is rejected
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

test("Fix 4: idempotency checks auth, role, hospital, operation & payload (real DB)", async () => {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: hosp } = await admin.from("hospitals").select("id").limit(1).single();
  const { data: dept } = await admin.from("departments").select("id").eq("hospital_id", hosp.id).limit(1).single();

  const tag = crypto.randomBytes(4).toString("hex");
  const billEmail = `fix4.bill.${tag}@test.billlive.local`;
  const patEmail = `fix4.pat.${tag}@test.billlive.local`;
  const pw = `Fix4!${crypto.randomBytes(8).toString("hex")}`;

  const { data: bAuth } = await admin.auth.admin.createUser({ email: billEmail, password: pw, email_confirm: true });
  const { data: pAuth } = await admin.auth.admin.createUser({ email: patEmail, password: pw, email_confirm: true });

  try {
    await admin.from("profiles").insert([
      { id: bAuth.user.id, hospital_id: hosp.id, full_name: "Fix4 Billing", email: billEmail, role: "billing", active: true },
      { id: pAuth.user.id, hospital_id: hosp.id, full_name: "Fix4 Patient", email: patEmail, role: "patient", active: true },
    ]);

    const { data: patient } = await admin
      .from("patients")
      .insert({ hospital_id: hosp.id, display_name: "Fix4 Pat", patient_reference: `F4-${tag}`, phone_e164: `+9196${Math.floor(10000000 + Math.random() * 89999999)}`, is_demo: true })
      .select()
      .single();

    const { data: adm } = await admin
      .from("admissions")
      .insert({ hospital_id: hosp.id, patient_id: patient.id, department_id: dept.id, session_code: `ADM-F4-${tag}`, status: "active" })
      .select()
      .single();

    const { data: svc } = await admin
      .from("services")
      .insert({ hospital_id: hosp.id, department_id: dept.id, code: `F4-${tag}`, service_name: "Fix4 Lab", category: "Lab", current_price_paise: 100000, requires_approval: false })
      .select()
      .single();

    const billClient = createClient(URL, ANON, { auth: { persistSession: false } });
    await billClient.auth.signInWithPassword({ email: billEmail, password: pw });

    const key = `f4-idem-${tag}`;
    const c1 = await billClient.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svc.id, p_quantity: 1, p_idempotency_key: key });
    assert.ifError(c1.error);

    // 1. Unauthorized patient replay must fail
    const patClient = createClient(URL, ANON, { auth: { persistSession: false } });
    await patClient.auth.signInWithPassword({ email: patEmail, password: pw });
    const leak = await patClient.rpc("record_deposit", { p_admission_id: adm.id, p_amount_paise: 50000, p_note: "leak test", p_idempotency_key: key });
    assert.ok(leak.error, "Expected unauthorized patient replay of idempotency key to fail");

    // 2. Reusing key for a DIFFERENT operation (record_deposit) must fail
    const diffOp = await billClient.rpc("record_deposit", { p_admission_id: adm.id, p_amount_paise: 50000, p_note: "reuse", p_idempotency_key: key });
    assert.ok(diffOp.error, "Expected reusing idempotency key for different operation to fail");

    // 3. Reusing key for a DIFFERENT payload (quantity=2) must fail
    const diffPayload = await billClient.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svc.id, p_quantity: 2, p_idempotency_key: key });
    assert.ok(diffPayload.error, "Expected reusing idempotency key with different quantity to fail");

    // 4. Exact same replay still succeeds idempotently
    const sameReplay = await billClient.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svc.id, p_quantity: 1, p_idempotency_key: key });
    assert.ifError(sameReplay.error);
    assert.equal(sameReplay.data.id, c1.data.id);
  } finally {
    await admin.auth.admin.deleteUser(bAuth.user.id).catch(() => {});
    await admin.auth.admin.deleteUser(pAuth.user.id).catch(() => {});
  }
});
