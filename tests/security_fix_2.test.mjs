/**
 * BillLive — tests/security_fix_2.test.mjs
 * Real-DB test for Fix 2: Approval bypass in post_charge.
 * Expects post_charge to reject:
 *   1. Mismatched service_id on estimate
 *   2. Mismatched estimated_amount_paise vs charge total
 *   3. Expired estimate
 *   4. Estimate with status 'declined' even if a prior 'acknowledged' row exists
 *   5. Reusing the same estimate_id for a second charge (unique index)
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

test("Fix 2: post_charge blocks approval bypasses and estimate reuse (real DB)", async () => {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: hosp } = await admin.from("hospitals").select("id").limit(1).single();
  const { data: dept } = await admin.from("departments").select("id").eq("hospital_id", hosp.id).limit(1).single();
  const hospitalId = hosp.id;
  const deptId = dept.id;

  const tag = crypto.randomBytes(4).toString("hex");
  const staffEmail = `fix2.staff.${tag}@test.billlive.local`;
  const patEmail = `fix2.pat.${tag}@test.billlive.local`;
  const pw = `Fix2!${crypto.randomBytes(8).toString("hex")}`;

  const { data: staffAuth } = await admin.auth.admin.createUser({ email: staffEmail, password: pw, email_confirm: true });
  const { data: patAuth } = await admin.auth.admin.createUser({ email: patEmail, password: pw, email_confirm: true });
  const staffId = staffAuth.user.id;
  const patUserId = patAuth.user.id;

  try {
    await admin.from("profiles").insert([
      { id: staffId, hospital_id: hospitalId, department_id: deptId, full_name: "Fix2 Admin", email: staffEmail, role: "admin", active: true },
      { id: patUserId, hospital_id: hospitalId, full_name: "Fix2 Patient", email: patEmail, role: "patient", active: true },
    ]);

    const { data: patient } = await admin
      .from("patients")
      .insert({ hospital_id: hospitalId, profile_id: patUserId, display_name: "Fix2 Patient", patient_reference: `T-${tag}`, phone_e164: `+9198${Math.floor(10000000 + Math.random() * 89999999)}`, is_demo: true })
      .select()
      .single();

    const { data: adm } = await admin
      .from("admissions")
      .insert({ hospital_id: hospitalId, patient_id: patient.id, department_id: deptId, session_code: `ADM-T-${tag}`, status: "active" })
      .select()
      .single();

    const { data: svcA } = await admin
      .from("services")
      .insert({ hospital_id: hospitalId, department_id: deptId, code: `T-A-${tag}`, service_name: "Test Expensive A", category: "Procedure", current_price_paise: 1000000, requires_approval: true })
      .select()
      .single();

    const { data: svcB } = await admin
      .from("services")
      .insert({ hospital_id: hospitalId, department_id: deptId, code: `T-B-${tag}`, service_name: "Test Expensive B", category: "Procedure", current_price_paise: 1000000, requires_approval: true })
      .select()
      .single();

    const staffClient = createClient(URL, ANON, { auth: { persistSession: false } });
    await staffClient.auth.signInWithPassword({ email: staffEmail, password: pw });

    const future = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const past = new Date(Date.now() - 3600 * 1000).toISOString();

    // Helper to create estimate + acknowledge
    async function makeEst({ service_id, amount_paise, expires_at, status = "acknowledged" }) {
      const { data: est } = await admin
        .from("procedure_estimates")
        .insert({
          hospital_id: hospitalId,
          admission_id: adm.id,
          department_id: deptId,
          service_id,
          procedure_name: "Test Proc",
          estimated_amount_paise: amount_paise,
          status,
          created_by: staffId,
          expires_at,
        })
        .select()
        .single();
      await admin.from("procedure_acknowledgements").insert({
        hospital_id: hospitalId,
        estimate_id: est.id,
        patient_id: patient.id,
        acknowledgement_status: "acknowledged",
      });
      return est.id;
    }

    // 1. Wrong service
    const wrongSvcEst = await makeEst({ service_id: svcB.id, amount_paise: 1000000, expires_at: future });
    const r1 = await staffClient.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svcA.id, p_quantity: 1, p_idempotency_key: `f2-1-${tag}`, p_estimate_id: wrongSvcEst });
    assert.ok(r1.error, "Expected wrong service_id estimate to be rejected");

    // 2. Wrong amount
    const wrongAmtEst = await makeEst({ service_id: svcA.id, amount_paise: 500000, expires_at: future });
    const r2 = await staffClient.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svcA.id, p_quantity: 1, p_idempotency_key: `f2-2-${tag}`, p_estimate_id: wrongAmtEst });
    assert.ok(r2.error, "Expected mismatched amount estimate to be rejected");

    // 3. Expired estimate
    const expiredEst = await makeEst({ service_id: svcA.id, amount_paise: 1000000, expires_at: past });
    const r3 = await staffClient.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svcA.id, p_quantity: 1, p_idempotency_key: `f2-3-${tag}`, p_estimate_id: expiredEst });
    assert.ok(r3.error, "Expected expired estimate to be rejected");

    // 4. Declined current status (despite earlier acknowledged row)
    const declinedEst = await makeEst({ service_id: svcA.id, amount_paise: 1000000, expires_at: future, status: "declined" });
    const r4 = await staffClient.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svcA.id, p_quantity: 1, p_idempotency_key: `f2-4-${tag}`, p_estimate_id: declinedEst });
    assert.ok(r4.error, "Expected declined-status estimate to be rejected");

    // 5. Valid estimate used twice -> second must fail
    const validEst = await makeEst({ service_id: svcA.id, amount_paise: 1000000, expires_at: future });
    const r5a = await staffClient.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svcA.id, p_quantity: 1, p_idempotency_key: `f2-5a-${tag}`, p_estimate_id: validEst });
    assert.ifError(r5a.error);
    const r5b = await staffClient.rpc("post_charge", { p_admission_id: adm.id, p_service_id: svcA.id, p_quantity: 1, p_idempotency_key: `f2-5b-${tag}`, p_estimate_id: validEst });
    assert.ok(r5b.error, "Expected reusing the same estimate_id for a second charge to be rejected");
  } finally {
    // billing_events are immutable so leave isolated test rows or rely on service cleanup
    await admin.auth.admin.deleteUser(staffId).catch(() => {});
    await admin.auth.admin.deleteUser(patUserId).catch(() => {});
  }
});
