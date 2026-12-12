import { NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isDemoMode } from "@/lib/supabase/config";
import { phoneOtpRequestSchema, normalizePhoneE164 } from "@/lib/validators";
import { generateSimulatedOtp, hashToken } from "@/lib/security";

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not configured yet. Add credentials to .env.local." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const parsed = phoneOtpRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid phone number." },
        { status: 400 }
      );
    }

    const phone = normalizePhoneE164(parsed.data.phone);
    const admin = createAdminSupabase();

    // If a QR token was provided, validate its hash, expiration, and revocation BEFORE sending OTP
    let qrAdmissionId: string | null = null;
    if (parsed.data.qrToken) {
      const tokenHash = hashToken(parsed.data.qrToken);
      const { data: qrRow } = await admin
        .from("qr_access_tokens")
        .select("id, admission_id, expires_at, revoked_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();

      if (!qrRow) {
        return NextResponse.json({ error: "Invalid QR access token." }, { status: 401 });
      }
      if (qrRow.revoked_at || new Date(qrRow.expires_at).getTime() < Date.now()) {
        return NextResponse.json(
          { error: "This QR access token has expired or been revoked." },
          { status: 401 }
        );
      }
      qrAdmissionId = qrRow.admission_id;
    }

    // Look up patient registered at admission
    const { data: patient } = await admin
      .from("patients")
      .select("id, hospital_id, profile_id")
      .eq("phone_e164", phone)
      .maybeSingle();

    if (!patient || !patient.profile_id) {
      return NextResponse.json(
        { error: "No registered admission found for this phone number." },
        { status: 404 }
      );
    }

    // If QR token belongs to a specific admission, enforce patient match
    if (qrAdmissionId) {
      const { data: adm } = await admin
        .from("admissions")
        .select("patient_id")
        .eq("id", qrAdmissionId)
        .maybeSingle();

      if (!adm || adm.patient_id !== patient.id) {
        return NextResponse.json(
          { error: "Phone number does not match the patient registered for this QR token." },
          { status: 403 }
        );
      }
    }

    const { code, hash } = generateSimulatedOtp();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    const { error: insertErr } = await admin.from("simulated_otps").insert({
      phone_e164: phone,
      otp_hash: hash,
      is_simulated: true,
      expires_at: expiresAt,
    });

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      simulated: true,
      message: "DEMO: Simulated OTP generated (no real SMS sent).",
      expires_at: expiresAt,
      // Only return simulated code when DEMO mode is explicitly enabled
      simulated_otp: isDemoMode() ? code : undefined,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to request OTP." },
      { status: 500 }
    );
  }
}
