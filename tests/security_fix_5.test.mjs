/**
 * BillLive — tests/security_fix_5.test.mjs
 * Real-DB test for Fix 5: RLS gaps.
 * Verifies:
 *   1. Direct INSERT into procedure_acknowledgements by patient is blocked (must use respond_to_estimate RPC)
 *   2. Direct INSERT into emergency_overrides by staff/admin is blocked (must use record_emergency_override RPC)
 *   3. Patient CANNOT create a billing_query referencing a billing_event from a different admission
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

test("Fix 5: RLS blocks direct ack/override inserts and cross-admission queries (real DB)", async () => {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: hosp } = await admin.from("hospitals").select("id").limit(1).single();
  const { data: dept } = await admin.from("departments").select("id").eq("hospital_id", hosp.id).limit(1).single();

  const tag = crypto.randomBytes(4).toString("hex");
  const p1Email = `fix5.p1.${tag}@test.billlive.local`;
  const sEmail = `fix5.s.${tag}@test.billlive.local`;
  const pw = `Fix5!${crypto.randomBytes(8).toString("hex")}`;

  const { data: p1Auth } = await admin.auth.admin.createUser({ email: p1Email, password: pw, email_confirm: true });
  const { data: sAuth } = await admin.auth.admin.createUser({ email: sEmail, password: pw, email_confirm: true });

  try {
    await admin.from("profiles").insert([
      { id: p1Auth.user.id, hospital_id: hosp.id, full_name: "Fix5 Pat1", email: p1Email, role: "patient", active: true },
      { id: sAuth.user.id, hospital_id: hosp.id, department_id: dept.id, full_name: "Fix5 Staff", email: sEmail, role: "staff", active: true },
    ]);

    const { data: pat1 } = await admin.from("patients").insert({ hospital_id: hosp.id, profile_id: p1Auth.user.id, display_name: "Fix5 Pat1", patient_reference: `F5A-${tag}`, phone_e164: `+9195${Math.floor(10000000 + Math.random() * 89999999)}`, is_demo: true }).select().single();
    const { data: pat2 } = await admin.from("patients").insert({ hospital_id: hosp.id, display_name: "Fix5 Pat2", patient_reference: `F5B-${tag}`, phone_e164: `+9194${Math.floor(10000000 + Math.random() * 89999999)}`, is_demo: true }).select().single();

    const { data: adm1 } = await admin.from("admissions").insert({ hospital_id: hosp.id, patient_id: pat1.id, department_id: dept.id, session_code: `ADM-F5A-${tag}`, status: "active" }).select().single();
    const { data: adm2 } = await admin.from("admissions").insert({ hospital_id: hosp.id, patient_id: pat2.id, department_id: dept.id, session_code: `ADM-F5B-${tag}`, status: "active" }).select().single();

    const { data: ev2, error: ev2Err } = await admin.from("billing_events").insert({
      hospital_id: hosp.id,
      admission_id: adm2.id,
      department_id: dept.id,
      event_type: "CHARGE",
      reference_id: `CHG-F5-${tag}`,
      idempotency_key: `f5-ev2-${tag}`,
      service_name: "Other patient charge",
      category: "Lab",
      quantity: 1,
      unit_price_paise: 100000,
      amount_paise: 100000,
      created_by: sAuth.user.id,
    }).select().single();
    assert.ifError(ev2Err);

    const { data: est1, error: est1Err } = await admin.from("procedure_estimates").insert({
      hospital_id: hosp.id,
      admission_id: adm1.id,
      department_id: dept.id,
      procedure_name: "Fix5 Est",
      estimated_amount_paise: 100000,
      status: "pending",
      created_by: sAuth.user.id,
      expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    }).select().single();
    assert.ifError(est1Err);

    const p1Client = createClient(URL, ANON, { auth: { persistSession: false } });
    const p1Sign = await p1Client.auth.signInWithPassword({ email: p1Email, password: pw });
    assert.ifError(p1Sign.error);

    const sClient = createClient(URL, ANON, { auth: { persistSession: false } });
    const sSign = await sClient.auth.signInWithPassword({ email: sEmail, password: pw });
    assert.ifError(sSign.error);

    // 1. Direct INSERT into procedure_acknowledgements must FAIL
    const directAck = await p1Client.from("procedure_acknowledgements").insert({
      hospital_id: hosp.id,
      estimate_id: est1.id,
      patient_id: pat1.id,
      acknowledgement_status: "acknowledged",
    });
    assert.ok(directAck.error, `Expected direct INSERT into procedure_acknowledgements to be blocked (got: ${JSON.stringify(directAck)})`);

    // 2. Direct INSERT into emergency_overrides must FAIL
    const directOv = await sClient.from("emergency_overrides").insert({
      hospital_id: hosp.id,
      estimate_id: est1.id,
      staff_id: sAuth.user.id,
      reason: "Direct override attempt bypassing RPC",
    });
    assert.ok(directOv.error, `Expected direct INSERT into emergency_overrides to be blocked (got: ${JSON.stringify(directOv)})`);

    // 3. Cross-admission billing query must FAIL
    const crossQuery = await p1Client.from("billing_queries").insert({
      hospital_id: hosp.id,
      admission_id: adm1.id,
      billing_event_id: ev2.id,
      patient_id: pat1.id,
      query_type: "unrecognized_service",
      description: "Trying to reference patient 2 billing event",
    });
    assert.ok(crossQuery.error, `Expected billing query referencing another admission's event to be blocked (got: ${JSON.stringify(crossQuery)})`);
  } finally {
    await admin.auth.admin.deleteUser(p1Auth.user.id).catch(() => {});
    await admin.auth.admin.deleteUser(sAuth.user.id).catch(() => {});
  }
});
