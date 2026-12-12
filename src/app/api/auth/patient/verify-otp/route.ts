import { NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { phoneOtpVerifySchema, normalizePhoneE164 } from "@/lib/validators";
import { hashToken, verifyOtpHash } from "@/lib/security";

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

    // Fetch latest unconsumed OTP for phone
    const { data: otpRow } = await admin
      .from("simulated_otps")
      .select("id, otp_hash, attempts, expires_at, consumed_at")
      .eq("phone_e164", phone)
      .is("consumed_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!otpRow) {
      return NextResponse.json(
        { error: "No active OTP found. Request a new code." },
        { status: 401 }
      );
    }

    if (new Date(otpRow.expires_at).getTime() < Date.now()) {
      return NextResponse.json({ error: "OTP has expired." }, { status: 401 });
    }

    if (otpRow.attempts >= 5) {
      return NextResponse.json(
        { error: "Too many invalid attempts. Request a new OTP." },
        { status: 429 }
      );
    }

    const valid = verifyOtpHash(parsed.data.otp, otpRow.otp_hash);
    if (!valid) {
      await admin
        .from("simulated_otps")
        .update({ attempts: otpRow.attempts + 1 })
        .eq("id", otpRow.id);
      return NextResponse.json({ error: "Incorrect verification code." }, { status: 401 });
    }

    // Consume OTP
    await admin
      .from("simulated_otps")
      .update({ consumed_at: new Date().toISOString() })
      .eq("id", otpRow.id);

    // Look up patient's linked Supabase Auth user
    const { data: patient } = await admin
      .from("patients")
      .select("profile_id, profiles(email)")
      .eq("phone_e164", phone)
      .maybeSingle();

    const profileRel = patient?.profiles as unknown as { email?: string } | null;
    const email = profileRel?.email;
    if (!email) {
      return NextResponse.json(
        { error: "Patient account is not linked to an auth login." },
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
