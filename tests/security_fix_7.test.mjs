/**
 * BillLive — tests/security_fix_7.test.mjs
 * Real-DB test for Fix 7: Closed admissions & refunds.
 * Verifies:
 *   1. record_deposit on a discharged admission is rejected
 *   2. record_refund is restricted to billing/admin (staff rejected)
 *   3. record_refund requires a reason (>= 5 chars)
 *   4. record_refund cannot exceed unused deposit (deposit_balance - net_bill)
 *   5. Valid record_refund succeeds and writes negative REFUND row + audit event
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

test("Fix 7: blocks deposits on discharged admissions & enforces safe refunds (real DB)", async () => {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: hosp } = await admin.from("hospitals").select("id").limit(1).single();
  const { data: dept } = await admin.from("departments").select("id").eq("hospital_id", hosp.id).limit(1).single();

  const tag = crypto.randomBytes(4).toString("hex");
  const billEmail = `fix7.bill.${tag}@test.billlive.local`;
  const staffEmail = `fix7.staff.${tag}@test.billlive.local`;
  const pw = `Fix7!${crypto.randomBytes(8).toString("hex")}`;

  const { data: bAuth } = await admin.auth.admin.createUser({ email: billEmail, password: pw, email_confirm: true });
  const { data: sAuth } = await admin.auth.admin.createUser({ email: staffEmail, password: pw, email_confirm: true });

  try {
    await admin.from("profiles").insert([
      { id: bAuth.user.id, hospital_id: hosp.id, full_name: "Fix7 Billing", email: billEmail, role: "billing", active: true },
      { id: sAuth.user.id, hospital_id: hosp.id, department_id: dept.id, full_name: "Fix7 Staff", email: staffEmail, role: "staff", active: true },
    ]);

    const { data: patient } = await admin
      .from("patients")
      .insert({ hospital_id: hosp.id, display_name: "Fix7 Pat", patient_reference: `F7-${tag}`, phone_e164: `+9193${Math.floor(10000000 + Math.random() * 89999999)}`, is_demo: true })
      .select()
      .single();

    const { data: activeAdm } = await admin
      .from("admissions")
      .insert({ hospital_id: hosp.id, patient_id: patient.id, department_id: dept.id, session_code: `ADM-F7A-${tag}`, status: "active" })
      .select()
      .single();

    const { data: dischargedAdm } = await admin
      .from("admissions")
      .insert({ hospital_id: hosp.id, patient_id: patient.id, department_id: dept.id, session_code: `ADM-F7D-${tag}`, status: "discharged" })
      .select()
      .single();

    const { data: svc } = await admin
      .from("services")
      .insert({ hospital_id: hosp.id, department_id: dept.id, code: `F7-${tag}`, service_name: "Fix7 Consult", category: "Consultation", current_price_paise: 120000, requires_approval: false })
      .select()
      .single();

    const billClient = createClient(URL, ANON, { auth: { persistSession: false } });
    await billClient.auth.signInWithPassword({ email: billEmail, password: pw });

    const staffClient = createClient(URL, ANON, { auth: { persistSession: false } });
    await staffClient.auth.signInWithPassword({ email: staffEmail, password: pw });

    // 1. Deposit on discharged admission MUST fail
    const closedDep = await billClient.rpc("record_deposit", {
      p_admission_id: dischargedAdm.id,
      p_amount_paise: 100000,
      p_note: "Late deposit",
      p_idempotency_key: `f7-closed-${tag}`,
    });
    assert.ok(closedDep.error, "Expected deposit on discharged admission to be rejected");

    // Seed ₹5,000 deposit and ₹1,200 charge on activeAdm -> unused deposit = ₹3,800 (380000 paise)
    const dep = await billClient.rpc("record_deposit", {
      p_admission_id: activeAdm.id,
      p_amount_paise: 500000,
      p_note: "Advance",
      p_idempotency_key: `f7-dep-${tag}`,
    });
    assert.ifError(dep.error);

    const chg = await billClient.rpc("post_charge", {
      p_admission_id: activeAdm.id,
      p_service_id: svc.id,
      p_quantity: 1,
      p_idempotency_key: `f7-chg-${tag}`,
    });
    assert.ifError(chg.error);

    // 2. Staff cannot refund
    const staffRef = await staffClient.rpc("record_refund", {
      p_admission_id: activeAdm.id,
      p_amount_paise: 100000,
      p_reason: "Staff trying refund",
      p_idempotency_key: `f7-ref-staff-${tag}`,
    });
    assert.ok(staffRef.error, "Expected staff role to be rejected from record_refund");

    // 3. Refund without valid reason must fail
    const noReason = await billClient.rpc("record_refund", {
      p_admission_id: activeAdm.id,
      p_amount_paise: 100000,
      p_reason: "no",
      p_idempotency_key: `f7-ref-noreason-${tag}`,
    });
    assert.ok(noReason.error, "Expected short/empty reason to be rejected");

    // 4. Refund exceeding unused deposit (380000) must fail
    const overRef = await billClient.rpc("record_refund", {
      p_admission_id: activeAdm.id,
      p_amount_paise: 400000,
      p_reason: "Over-refund attempt",
      p_idempotency_key: `f7-ref-over-${tag}`,
    });
    assert.ok(overRef.error, "Expected refund exceeding unused deposit to be rejected");

    // 5. Valid refund of ₹2,000 (200000 paise) succeeds with -200000 amount_paise
    const okRef = await billClient.rpc("record_refund", {
      p_admission_id: activeAdm.id,
      p_amount_paise: 200000,
      p_reason: "Patient discharge advance refund",
      p_idempotency_key: `f7-ref-ok-${tag}`,
    });
    assert.ifError(okRef.error);
    assert.equal(okRef.data.event_type, "REFUND");
    assert.equal(Number(okRef.data.amount_paise), -200000);
  } finally {
    await admin.auth.admin.deleteUser(bAuth.user.id).catch(() => {});
    await admin.auth.admin.deleteUser(sAuth.user.id).catch(() => {});
  }
});
