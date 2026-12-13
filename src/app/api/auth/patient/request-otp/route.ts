import { NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { emailOtpRequestSchema } from "@/lib/validators";
import { hashToken } from "@/lib/security";
import { checkRateLimit } from "@/lib/rate-limit";

const GENERIC_OTP_RESPONSE = {
  ok: true,
  message:
    "If an active patient account is registered for this email, an 8-digit verification code has been sent.",
};

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Authentication service is not configured." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const parsed = emailOtpRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Enter a valid email address." },
        { status: 400 }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();

    // Server-side rate limit: max 3 OTP requests per 10 minutes per email
    const limit = checkRateLimit(`otp-req:${email}`, 3, 10 * 60 * 1000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: `Too many code requests. Please wait ${limit.retryAfterSeconds} seconds before trying again.` },
        { status: 429 }
      );
    }

    const admin = createAdminSupabase();

    // If a QR token was provided, validate its hash, expiration, and revocation upfront
    let qrAdmissionId: string | null = null;
    if (parsed.data.qrToken) {
      const tokenHash = hashToken(parsed.data.qrToken);
      const { data: qrRow } = await admin
        .from("qr_access_tokens")
        .select("id, admission_id, expires_at, revoked_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();

      if (!qrRow || qrRow.revoked_at || new Date(qrRow.expires_at).getTime() <= Date.now()) {
        return NextResponse.json(
          { error: "This QR access token is invalid, expired, or has been revoked." },
          { status: 401 }
        );
      }
      qrAdmissionId = qrRow.admission_id;
    }

    // Check active patient profile without leaking registration status
    const { data: profile } = await admin
      .from("profiles")
      .select("id, role, active")
      .ilike("email", email)
      .maybeSingle();

    if (!profile || !profile.active || profile.role !== "patient") {
      return NextResponse.json(GENERIC_OTP_RESPONSE);
    }

    const { data: patient } = await admin
      .from("patients")
      .select("id")
      .eq("profile_id", profile.id)
      .maybeSingle();

    if (!patient) {
      return NextResponse.json(GENERIC_OTP_RESPONSE);
    }

    if (qrAdmissionId) {
      const { data: adm } = await admin
        .from("admissions")
        .select("patient_id")
        .eq("id", qrAdmissionId)
        .maybeSingle();

      if (!adm || adm.patient_id !== patient.id) {
        return NextResponse.json(GENERIC_OTP_RESPONSE);
      }
    }

    // Send real 6-digit email OTP via Supabase Auth (custom SMTP configured in dashboard)
    const supabase = await createServerSupabase();
    await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: false,
      },
    });

    return NextResponse.json(GENERIC_OTP_RESPONSE);
  } catch {
    return NextResponse.json(
      { error: "Unable to process verification request." },
      { status: 500 }
    );
  }
}
