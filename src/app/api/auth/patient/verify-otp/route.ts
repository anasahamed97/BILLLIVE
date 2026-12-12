import { NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { phoneOtpVerifySchema, normalizePhoneE164 } from "@/lib/validators";
import { hashToken } from "@/lib/security";

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not configured yet." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const parsed = phoneOtpVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid verification input." },
        { status: 400 }
      );
    }

    const phone = normalizePhoneE164(parsed.data.phone);
    const admin = createAdminSupabase();

    // Check QR token if provided
    if (parsed.data.qrToken) {
      const tokenHash = hashToken(parsed.data.qrToken);
      const { data: qrRow } = await admin
        .from("qr_access_tokens")
        .select("id, expires_at, revoked_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();

      if (!qrRow || qrRow.revoked_at || new Date(qrRow.expires_at).getTime() < Date.now()) {
        return NextResponse.json(
          { error: "Invalid, expired, or revoked QR access token." },
          { status: 401 }
        );
      }
    }

    // Atomically verify & consume OTP on PostgreSQL (rate-limited & race-safe)
    const otpHash = hashToken(`otp:${parsed.data.otp}`);
    const { data: otpRes, error: otpRpcErr } = await admin.rpc("consume_simulated_otp", {
      p_phone_e164: phone,
      p_otp_hash: otpHash,
    });

    if (otpRpcErr) {
      return NextResponse.json({ error: otpRpcErr.message }, { status: 500 });
    }

    const result = otpRes as { ok?: boolean; status?: number; error?: string } | null;
    if (!result?.ok) {
      return NextResponse.json(
        { error: result?.error || "OTP verification failed." },
        { status: result?.status || 401 }
      );
    }

    // Look up patient's linked profile strictly by profile_id (never trust profiles.email)
    const { data: patient } = await admin
      .from("patients")
      .select("id, profile_id")
      .eq("phone_e164", phone)
      .maybeSingle();

    if (!patient?.profile_id) {
      return NextResponse.json(
        { error: "Patient account is not linked to an auth login." },
        { status: 404 }
      );
    }

    const { data: profile } = await admin
      .from("profiles")
      .select("id, role, active")
      .eq("id", patient.profile_id)
      .maybeSingle();

    if (!profile || !profile.active || profile.role !== "patient") {
      return NextResponse.json(
        { error: "OTP login is permitted only for active patient accounts." },
        { status: 403 }
      );
    }

    // Fetch authoritative auth email directly from Supabase Auth by profile_id
    const { data: authUserData, error: authUserErr } = await admin.auth.admin.getUserById(
      patient.profile_id
    );
    const email = authUserData?.user?.email;
    if (authUserErr || !email) {
      return NextResponse.json(
        { error: "Patient auth user could not be verified." },
        { status: 404 }
      );
    }

    // Mint a real Supabase Auth session using server-side magiclink token hash
    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email,
    });

    if (linkError || !linkData?.properties?.hashed_token) {
      return NextResponse.json(
        { error: linkError?.message || "Failed to create login session." },
        { status: 500 }
      );
    }

    const supabase = await createServerSupabase();
    const { error: verifyErr } = await supabase.auth.verifyOtp({
      type: "magiclink",
      token_hash: linkData.properties.hashed_token,
    });

    if (verifyErr) {
      return NextResponse.json({ error: verifyErr.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      redirectTo: "/patient/dashboard",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "OTP verification failed." },
      { status: 500 }
    );
  }
}
