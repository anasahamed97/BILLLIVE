import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { registerPatientSchema, normalizePhoneE164 } from "@/lib/validators";
import { rupeesToPaise } from "@/lib/money";

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const { data: actor } = await supabase
      .from("profiles")
      .select("hospital_id, role")
      .eq("id", user.id)
      .single();

    if (!actor || !["admin", "billing"].includes(actor.role)) {
      return NextResponse.json(
        { error: "Only admin or billing staff can register new admissions." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const parsed = registerPatientSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid patient payload." },
        { status: 400 }
      );
    }

    const phone = normalizePhoneE164(parsed.data.phone);
    const depositPaise = rupeesToPaise(parsed.data.initial_deposit_rupees);
    const admin = createAdminSupabase();

    // Create internal auth login email (patients authenticate via simulated OTP)
    const slug = crypto.randomBytes(6).toString("hex");
    const internalEmail = `patient.${slug}@patients.billlive.local`;
    const { data: authUser, error: authErr } = await admin.auth.admin.createUser({
      email: internalEmail,
      password: crypto.randomBytes(24).toString("hex"),
      email_confirm: true,
      user_metadata: { full_name: parsed.data.display_name, phone_e164: phone },
    });

    if (authErr || !authUser.user) {
      return NextResponse.json(
        { error: authErr?.message || "Failed to create patient auth record." },
        { status: 400 }
      );
    }

    await admin.from("profiles").insert({
      id: authUser.user.id,
      hospital_id: actor.hospital_id,
      department_id: null,
      full_name: parsed.data.display_name,
      email: internalEmail,
      phone_e164: phone,
      role: "patient",
      active: true,
    });

    const patientRef = `BL-PAT-${Math.floor(1000 + Math.random() * 9000)}`;
    const sessionCode = `ADM-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const { data: patient, error: patErr } = await admin
      .from("patients")
      .insert({
        hospital_id: actor.hospital_id,
        profile_id: authUser.user.id,
        display_name: parsed.data.display_name,
        patient_reference: patientRef,
        phone_e164: phone,
        is_demo: process.env.NEXT_PUBLIC_DEMO_MODE !== "false",
      })
      .select()
      .single();

    if (patErr) {
      return NextResponse.json({ error: patErr.message }, { status: 400 });
    }

    const { data: admission, error: admErr } = await admin
      .from("admissions")
      .insert({
        hospital_id: actor.hospital_id,
        patient_id: patient.id,
        department_id: parsed.data.department_id,
        session_code: sessionCode,
        ward_label: parsed.data.ward_label,
        status: "active",
      })
      .select()
      .single();

    if (admErr) {
      return NextResponse.json({ error: admErr.message }, { status: 400 });
    }

    await admin.from("financial_thresholds").insert({
      hospital_id: actor.hospital_id,
      admission_id: admission.id,
      deposit_threshold_percent: 75,
      deposit_threshold_paise: Math.max(Math.floor(depositPaise * 0.75), 500000),
      out_of_pocket_threshold_paise: 2500000,
      insurance_estimate_paise: 0,
    });

    if (depositPaise > 0) {
      await supabase.rpc("record_deposit", {
        p_admission_id: admission.id,
        p_amount_paise: depositPaise,
        p_note: "Initial admission deposit",
        p_idempotency_key: `init-dep-${admission.id}`,
      });
    }

    return NextResponse.json({ ok: true, patient, admission });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to register patient." },
      { status: 500 }
    );
  }
}
