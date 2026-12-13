import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { createServerSupabase } from "@/lib/supabase/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { generateQrToken } from "@/lib/security";
import { getAppUrl } from "@/lib/supabase/config";
import { safeApiError } from "@/lib/api-errors";

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("hospital_id, role")
      .eq("id", user.id)
      .single();

    if (!profile || !["admin", "billing", "staff"].includes(profile.role)) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 403 });
    }

    const { admission_id, expires_hours = 24 } = await request.json();
    if (!admission_id) {
      return NextResponse.json({ error: "admission_id is required." }, { status: 400 });
    }

    const admin = createAdminSupabase();
    const { data: adm } = await admin
      .from("admissions")
      .select("id, hospital_id")
      .eq("id", admission_id)
      .maybeSingle();

    if (!adm || adm.hospital_id !== profile.hospital_id) {
      return NextResponse.json({ error: "Admission not found in your hospital." }, { status: 404 });
    }

    // Random high-entropy token — ZERO patient or bill data in the QR code!
    const { rawToken, tokenHash } = generateQrToken();
    const expiresAt = new Date(
      Date.now() + Math.min(Math.max(Number(expires_hours) || 24, 1), 168) * 60 * 60 * 1000
    ).toISOString();

    const { error: insErr } = await admin.from("qr_access_tokens").insert({
      hospital_id: profile.hospital_id,
      admission_id: adm.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      created_by: user.id,
    });

    if (insErr) {
      return NextResponse.json({ error: safeApiError(insErr, "Could not create QR token.") }, { status: 500 });
    }

    const appUrl = getAppUrl();
    const verifyUrl = `${appUrl}/verify?t=${encodeURIComponent(rawToken)}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      width: 240,
      margin: 2,
      color: { dark: "#0f172a", light: "#ffffff" },
    });

    return NextResponse.json({
      ok: true,
      verify_url: verifyUrl,
      qr_data_url: qrDataUrl,
      expires_at: expiresAt,
    });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to generate QR token.") },
      { status: 500 }
    );
  }
}
