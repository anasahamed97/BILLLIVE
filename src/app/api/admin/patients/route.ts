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

    const email = parsed.data.email.trim().toLowerCase();
    const phone = normalizePhoneE164(parsed.data.phone);
    const depositPaise = rupeesToPaise(parsed.data.initial_deposit_rupees);
    const admin = createAdminSupabase();

    // Ensure email is unique across hospital profiles before creating an auth user
    const { data: existingProfile } = await admin
      .from("profiles")
      .select("id")
      .ilike("email", email)
      .maybeSingle();

    if (existingProfile) {
      return NextResponse.json(
        { error: "An account with this email address already exists." },
        { status: 409 }
      );
    }

    const { data: authUser, error: authErr } = await admin.auth.admin.createUser({
      email,
      password: crypto.randomBytes(24).toString("hex"),
      email_confirm: true,
      user_metadata: { full_name: parsed.data.display_name, phone_e164: phone },
    });

    if (authErr || !authUser.user) {
      const status = authErr?.message?.toLowerCase().includes("already") ? 409 : 400;
      return NextResponse.json(
        { error: status === 409 ? "An account with this email address already exists." : "Could not create patient login account." },
        { status }
      );
    }

    const createdUserId = authUser.user.id;
    let createdAdmissionId: string | null = null;
    let createdPatientId: string | null = null;

    try {
      const { error: profErr } = await admin.from("profiles").insert({
        id: createdUserId,
        hospital_id: actor.hospital_id,
        department_id: null,
        full_name: parsed.data.display_name,
        email,
        phone_e164: phone,
        role: "patient",
        active: true,
      });
      if (profErr) throw profErr;

      const patientRef = `BL-PAT-${crypto.randomInt(100000, 999999)}`;
      const sessionCode = `ADM-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;

      const { data: patient, error: patErr } = await admin
        .from("patients")
        .insert({
          hospital_id: actor.hospital_id,
          profile_id: createdUserId,
          display_name: parsed.data.display_name,
          patient_reference: patientRef,
          phone_e164: phone,
          is_demo: false,
        })
        .select()
        .single();
      if (patErr || !patient) throw patErr || new Error("Failed to insert patient.");
      createdPatientId = patient.id;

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
      if (admErr || !admission) throw admErr || new Error("Failed to insert admission.");
      createdAdmissionId = admission.id;

      const { error: thrErr } = await admin.from("financial_thresholds").insert({
        hospital_id: actor.hospital_id,
        admission_id: admission.id,
        deposit_threshold_percent: 75,
        deposit_threshold_paise: Math.max(Math.floor(depositPaise * 0.75), 500000),
        out_of_pocket_threshold_paise: 2500000,
        insurance_estimate_paise: 0,
      });
      if (thrErr) throw thrErr;

      if (depositPaise > 0) {
        const { error: depErr } = await supabase.rpc("record_deposit", {
          p_admission_id: admission.id,
          p_amount_paise: depositPaise,
          p_note: "Initial admission deposit",
          p_idempotency_key: `init-dep-${admission.id}`,
        });
        if (depErr) throw depErr;
      }

      return NextResponse.json({ ok: true, patient, admission });
    } catch {
      // Roll back partial records so no orphan auth user or half-created admission remains
      if (createdAdmissionId) {
        await admin.from("admissions").delete().eq("id", createdAdmissionId);
      }
      if (createdPatientId) {
        await admin.from("patients").delete().eq("id", createdPatientId);
      }
      await admin.from("profiles").delete().eq("id", createdUserId);
      await admin.auth.admin.deleteUser(createdUserId);

      return NextResponse.json(
        { error: "Failed to register patient admission. No partial account was left behind." },
        { status: 400 }
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Failed to register patient." },
      { status: 500 }
    );
  }
}
