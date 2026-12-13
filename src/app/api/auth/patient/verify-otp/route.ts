import { NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { emailOtpVerifySchema } from "@/lib/validators";
import { hashToken } from "@/lib/security";
import { checkRateLimit, resetRateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Authentication service is not configured." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const parsed = emailOtpVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid verification input." },
        { status: 400 }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();

    // Server-side rate limit: max 5 verification attempts per 10 minutes per email
    const limit = checkRateLimit(`otp-verify:${email}`, 5, 10 * 60 * 1000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: `Too many verification attempts. Try again in ${limit.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const admin = createAdminSupabase();

    // Validate QR token if provided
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

    // Verify 6-digit email OTP with Supabase Auth on the server
    const supabase = await createServerSupabase();
    const { data: verifyData, error: verifyErr } = await supabase.auth.verifyOtp({
      email,
      token: parsed.data.otp,
      type: "email",
    });

    if (verifyErr || !verifyData.user) {
      return NextResponse.json(
        { error: "Invalid or expired verification code." },
        { status: 401 }
      );
    }

    const userId = verifyData.user.id;

    // Enforce active patient role
    const { data: profile } = await admin
      .from("profiles")
      .select("id, role, active")
      .eq("id", userId)
      .maybeSingle();

    if (!profile || !profile.active || profile.role !== "patient") {
      await supabase.auth.signOut();
      return NextResponse.json(
        { error: "OTP login is permitted only for active patient accounts." },
        { status: 403 }
      );
    }

    // Verify signed-in patient owns the admission in the QR token (if QR flow)
    if (qrAdmissionId) {
      const { data: patient } = await admin
        .from("patients")
        .select("id")
        .eq("profile_id", userId)
        .maybeSingle();

      const { data: adm } = await admin
        .from("admissions")
        .select("patient_id")
        .eq("id", qrAdmissionId)
        .maybeSingle();

      if (!patient || !adm || adm.patient_id !== patient.id) {
        await supabase.auth.signOut();
        return NextResponse.json(
          { error: "You are not authorized to access this QR admission record." },
          { status: 403 }
        );
      }
    }

    resetRateLimit(`otp-verify:${email}`);

    return NextResponse.json({
      ok: true,
      redirectTo: "/patient/dashboard",
    });
  } catch {
    return NextResponse.json(
      { error: "Verification failed. Please try again." },
      { status: 500 }
    );
  }
}
