/**
 * BillLive — tests/security_fix_3.test.mjs
 * Real-DB test for Fix 3: Reversal after adjustment must negate remaining net
 * (charge + adjustments) so net for that charge becomes 0, never negative.
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

test("Fix 3: post_reversal negates remaining net after adjustment (real DB)", async () => {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: hosp } = await admin.from("hospitals").select("id").limit(1).single();
  const { data: dept } = await admin.from("departments").select("id").eq("hospital_id", hosp.id).limit(1).single();

  const tag = crypto.randomBytes(4).toString("hex");
  const email = `fix3.bill.${tag}@test.billlive.local`;
  const pw = `Fix3!${crypto.randomBytes(8).toString("hex")}`;
  const { data: authRes } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true });
  const uid = authRes.user.id;

  try {
    await admin.from("profiles").insert({
      id: uid,
      hospital_id: hosp.id,
      full_name: "Fix3 Billing",
      email,
      role: "billing",
      active: true,
    });

    const { data: patient } = await admin
      .from("patients")
      .insert({ hospital_id: hosp.id, display_name: "Fix3 Pat", patient_reference: `F3-${tag}`, phone_e164: `+9197${Math.floor(10000000 + Math.random() * 89999999)}`, is_demo: true })
      .select()
      .single();

    const { data: adm } = await admin
      .from("admissions")
      .insert({ hospital_id: hosp.id, patient_id: patient.id, department_id: dept.id, session_code: `ADM-F3-${tag}`, status: "active" })
      .select()
      .single();

    const { data: svc } = await admin
      .from("services")
      .insert({ hospital_id: hosp.id, department_id: dept.id, code: `F3-${tag}`, service_name: "Fix3 Service", category: "Lab", current_price_paise: 200000, requires_approval: false })
      .select()
      .single();

    const client = createClient(URL, ANON, { auth: { persistSession: false } });
    await client.auth.signInWithPassword({ email, password: pw });

    // Charge ₹2,000
    const chg = await client.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svc.id, p_quantity: 1, p_idempotency_key: `f3-chg-${tag}` });
    assert.ifError(chg.error);

    // Partial adjustment -₹500 -> remaining net = ₹1,500
    const adj = await client.rpc("post_adjustment", { p_original_event_id: chg.data.id, p_adjustment_amount_paise: -50000, p_reason: "Partial billing discount", p_idempotency_key: `f3-adj-${tag}` });
    assert.ifError(adj.error);

    // Reversal MUST be -₹1,500 (-150000 paise), NOT -₹2,000!
    const rev = await client.rpc("post_reversal", { p_original_event_id: chg.data.id, p_reason: "Full cancellation of remaining charge", p_idempotency_key: `f3-rev-${tag}` });
    assert.ifError(rev.error);
    assert.equal(Number(rev.data.amount_paise), -150000, `Expected reversal of -150000 paise (remaining net), got ${rev.data.amount_paise}`);
  } finally {
    await admin.auth.admin.deleteUser(uid).catch(() => {});
  }
});
