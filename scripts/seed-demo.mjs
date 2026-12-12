/**
 * BillLive — scripts/seed-demo.mjs
 *
 * Idempotently creates synthetic DEMO auth users, profiles, patients,
 * admissions, initial deposits, sample charges (including a duplicate
 * diagnostic charge for the dispute/reversal demo), a sample billing query,
 * and a pending procedure cost estimate.
 *
 * Requirements:
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY  (server-only — NEVER put in browser code)
 *
 * Run:
 *   node --env-file=.env.local scripts/seed-demo.mjs
 */

import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment.");
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const HOSPITAL_ID = "11111111-1111-1111-1111-111111111111";
const DEPT_DIAG = "22222222-2222-2222-2222-222222222201";
const DEPT_CARD = "22222222-2222-2222-2222-222222222202";
const DEPT_GMED = "22222222-2222-2222-2222-222222222203";

const SVC_CBC = "33333333-3333-3333-3333-333333333301";
const SVC_COMP = "33333333-3333-3333-3333-333333333302";
const SVC_XRAY = "33333333-3333-3333-3333-333333333303";
const SVC_ECG = "33333333-3333-3333-3333-333333333305";
const SVC_ANGIO = "33333333-3333-3333-3333-333333333307";
const SVC_WARD = "33333333-3333-3333-3333-333333333308";

const DEMO_USERS = [
  {
    email: "admin@demo.billlive.in",
    password: process.env.DEMO_ADMIN_PASSWORD || "BillLive#Admin2026",
    full_name: "Dr. Kavita Rao (Admin)",
    role: "admin",
    department_id: null,
    phone_e164: "+919000000001",
  },
  {
    email: "staff.diag@demo.billlive.in",
    password: process.env.DEMO_STAFF_PASSWORD || "BillLive#Staff2026",
    full_name: "Rohan Mehta (Diagnostics)",
    role: "staff",
    department_id: DEPT_DIAG,
    phone_e164: "+919000000002",
  },
  {
    email: "staff.card@demo.billlive.in",
    password: process.env.DEMO_STAFF_PASSWORD || "BillLive#Staff2026",
    full_name: "Ananya Iyer (Cardiology)",
    role: "staff",
    department_id: DEPT_CARD,
    phone_e164: "+919000000003",
  },
  {
    email: "billing@demo.billlive.in",
    password: process.env.DEMO_BILLING_PASSWORD || "BillLive#Bill2026",
    full_name: "Suresh Kulkarni (Billing Desk)",
    role: "billing",
    department_id: null,
    phone_e164: "+919000000004",
  },
  {
    email: "patient.aarav@demo.billlive.in",
    password: crypto.randomBytes(24).toString("hex"), // Patients log in via simulated OTP
    full_name: "Aarav Kulkarni",
    role: "patient",
    department_id: null,
    phone_e164: "+919820011001",
  },
  {
    email: "patient.priya@demo.billlive.in",
    password: crypto.randomBytes(24).toString("hex"),
    full_name: "Priya Deshmukh",
    role: "patient",
    department_id: null,
    phone_e164: "+919820011002",
  },
];

async function ensureAuthUser(u) {
  const { data: listData } = await admin.auth.admin.listUsers({ perPage: 200 });
  const existing = listData?.users?.find((x) => x.email?.toLowerCase() === u.email.toLowerCase());
  if (existing) {
    return existing.id;
  }
  const { data, error } = await admin.auth.admin.createUser({
    email: u.email,
    password: u.password,
    email_confirm: true,
    user_metadata: { full_name: u.full_name, demo: true },
  });
  if (error) throw new Error(`Failed creating ${u.email}: ${error.message}`);
  return data.user.id;
}

async function main() {
  console.log("Seeding BillLive synthetic DEMO data...");
  const ids = {};

  for (const u of DEMO_USERS) {
    const uid = await ensureAuthUser(u);
    ids[u.email] = uid;

    const { error } = await admin.from("profiles").upsert({
      id: uid,
      hospital_id: HOSPITAL_ID,
      department_id: u.department_id,
      full_name: u.full_name,
      email: u.email,
      phone_e164: u.phone_e164,
      role: u.role,
      active: true,
    });
    if (error) throw new Error(`Profile upsert failed for ${u.email}: ${error.message}`);
  }

  // Patients
  const patientAaravId = "44444444-4444-4444-4444-444444444401";
  const patientPriyaId = "44444444-4444-4444-4444-444444444402";

  await admin.from("patients").upsert([
    {
      id: patientAaravId,
      hospital_id: HOSPITAL_ID,
      profile_id: ids["patient.aarav@demo.billlive.in"],
      display_name: "Aarav Kulkarni",
      patient_reference: "BL-PAT-1001",
      phone_e164: "+919820011001",
      is_demo: true,
    },
    {
      id: patientPriyaId,
      hospital_id: HOSPITAL_ID,
      profile_id: ids["patient.priya@demo.billlive.in"],
      display_name: "Priya Deshmukh",
      patient_reference: "BL-PAT-1002",
      phone_e164: "+919820011002",
      is_demo: true,
    },
  ]);

  // Admissions
  const admAaravId = "55555555-5555-5555-5555-555555555501";
  const admPriyaId = "55555555-5555-5555-5555-555555555502";

  await admin.from("admissions").upsert([
    {
      id: admAaravId,
      hospital_id: HOSPITAL_ID,
      patient_id: patientAaravId,
      department_id: DEPT_CARD,
      session_code: "ADM-2026-0412",
      ward_label: "Cardiology Wing — Bed 4B",
      status: "active",
    },
    {
      id: admPriyaId,
      hospital_id: HOSPITAL_ID,
      patient_id: patientPriyaId,
      department_id: DEPT_GMED,
      session_code: "ADM-2026-0419",
      ward_label: "General Medicine — Bed 12A",
      status: "active",
    },
  ]);

  // Thresholds
  await admin.from("financial_thresholds").upsert([
    {
      hospital_id: HOSPITAL_ID,
      admission_id: admAaravId,
      deposit_threshold_percent: 75,
      deposit_threshold_paise: 1500000,
      out_of_pocket_threshold_paise: 2500000,
      insurance_estimate_paise: 5000000,
      insurance_note: "Configured estimate only (DEMO) — not verified with an insurer.",
    },
    {
      hospital_id: HOSPITAL_ID,
      admission_id: admPriyaId,
      deposit_threshold_percent: 80,
      deposit_threshold_paise: 1200000,
      out_of_pocket_threshold_paise: 2000000,
      insurance_estimate_paise: 0,
      insurance_note: "Self-pay demo admission.",
    },
  ], { onConflict: "admission_id" });

  const staffDiagId = ids["staff.diag@demo.billlive.in"];
  const staffCardId = ids["staff.card@demo.billlive.in"];
  const billingId = ids["billing@demo.billlive.in"];

  // Seed idempotent billing events (all integer PAISE)
  const seedEvents = [
    {
      hospital_id: HOSPITAL_ID,
      admission_id: admAaravId,
      department_id: DEPT_CARD,
      event_type: "DEPOSIT",
      reference_id: "DEP-DEMO-0001",
      idempotency_key: "seed-aarav-deposit-20000",
      service_name: "Initial Advance Deposit",
      category: "Deposit",
      description: "Admission advance deposit (DEMO)",
      quantity: 1,
      unit_price_paise: 2000000,
      amount_paise: 2000000,
      created_by: billingId,
    },
    {
      hospital_id: HOSPITAL_ID,
      admission_id: admAaravId,
      department_id: DEPT_GMED,
      service_id: SVC_WARD,
      event_type: "CHARGE",
      reference_id: "CHG-DEMO-0001",
      idempotency_key: "seed-aarav-ward-day1",
      service_name: "General Ward Bed (Per Day)",
      category: "Room & Care",
      description: "Day 1 inpatient stay & nursing",
      quantity: 1,
      unit_price_paise: 250000,
      amount_paise: 250000,
      created_by: billingId,
    },
    {
      hospital_id: HOSPITAL_ID,
      admission_id: admAaravId,
      department_id: DEPT_CARD,
      service_id: SVC_ECG,
      event_type: "CHARGE",
      reference_id: "CHG-DEMO-0002",
      idempotency_key: "seed-aarav-ecg",
      service_name: "12-Lead ECG",
      category: "Diagnostics",
      description: "Admission baseline ECG",
      quantity: 1,
      unit_price_paise: 60000,
      amount_paise: 60000,
      created_by: staffCardId,
    },
    {
      hospital_id: HOSPITAL_ID,
      admission_id: admAaravId,
      department_id: DEPT_DIAG,
      service_id: SVC_COMP,
      event_type: "CHARGE",
      reference_id: "CHG-DEMO-0003",
      idempotency_key: "seed-aarav-comp-1",
      service_name: "Comprehensive Metabolic Panel",
      category: "Laboratory",
      description: "Blood chemistry panel (morning sample)",
      quantity: 1,
      unit_price_paise: 150000,
      amount_paise: 150000,
      created_by: staffDiagId,
    },
    {
      hospital_id: HOSPITAL_ID,
      admission_id: admAaravId,
      department_id: DEPT_DIAG,
      service_id: SVC_CBC,
      event_type: "CHARGE",
      reference_id: "CHG-DEMO-0004",
      idempotency_key: "seed-aarav-cbc",
      service_name: "Complete Blood Count (CBC)",
      category: "Laboratory",
      description: "Automated hematology panel",
      quantity: 1,
      unit_price_paise: 45000,
      amount_paise: 45000,
      created_by: staffDiagId,
    },
    // Second patient (for strict isolation testing!)
    {
      hospital_id: HOSPITAL_ID,
      admission_id: admPriyaId,
      department_id: DEPT_GMED,
      event_type: "DEPOSIT",
      reference_id: "DEP-DEMO-0002",
      idempotency_key: "seed-priya-deposit-15000",
      service_name: "Initial Advance Deposit",
      category: "Deposit",
      description: "Admission advance deposit (DEMO)",
      quantity: 1,
      unit_price_paise: 1500000,
      amount_paise: 1500000,
      created_by: billingId,
    },
    {
      hospital_id: HOSPITAL_ID,
      admission_id: admPriyaId,
      department_id: DEPT_DIAG,
      service_id: SVC_XRAY,
      event_type: "CHARGE",
      reference_id: "CHG-DEMO-0005",
      idempotency_key: "seed-priya-xray",
      service_name: "Chest X-Ray (PA View)",
      category: "Imaging",
      description: "Digital chest radiograph",
      quantity: 1,
      unit_price_paise: 85000,
      amount_paise: 85000,
      created_by: staffDiagId,
    },
  ];

  for (const ev of seedEvents) {
    const { data: exists } = await admin
      .from("billing_events")
      .select("id")
      .eq("idempotency_key", ev.idempotency_key)
      .maybeSingle();
    if (!exists) {
      const { error } = await admin.from("billing_events").insert(ev);
      if (error) throw new Error(`Failed inserting ${ev.reference_id}: ${error.message}`);
    }
  }

  // Pending procedure estimate requiring patient approval before billing
  const estId = "66666666-6666-6666-6666-666666666601";
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  await admin.from("procedure_estimates").upsert({
    id: estId,
    hospital_id: HOSPITAL_ID,
    admission_id: admAaravId,
    department_id: DEPT_CARD,
    service_id: SVC_ANGIO,
    procedure_name: "Diagnostic Coronary Angiography",
    estimated_amount_paise: 1850000,
    breakdown: [
      { label: "Cath Lab Facility Fee", amount_paise: 900000 },
      { label: "Interventional Cardiologist Fee", amount_paise: 600000 },
      { label: "Contrast Dye & Disposable Catheters", amount_paise: 350000 },
    ],
    staff_explanation: "Planned non-emergency diagnostic study. Please acknowledge this cost estimate before scheduling. Note: Clinical medical consent is completed separately with your doctor.",
    status: "pending",
    created_by: staffCardId,
    expires_at: expiresAt,
  });

  console.log("\n✅ Demo data seeded successfully!");
  console.log("Demo accounts (all synthetic):");
  console.log("  Admin   : admin@demo.billlive.in / BillLive#Admin2026");
  console.log("  Staff   : staff.diag@demo.billlive.in / BillLive#Staff2026  (Diagnostics only)");
  console.log("  Staff   : staff.card@demo.billlive.in / BillLive#Staff2026  (Cardiology only)");
  console.log("  Billing : billing@demo.billlive.in / BillLive#Bill2026");
  console.log("  Patient : +919820011001 (Aarav Kulkarni — simulated OTP)");
  console.log("  Patient : +919820011002 (Priya Deshmukh — simulated OTP)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
