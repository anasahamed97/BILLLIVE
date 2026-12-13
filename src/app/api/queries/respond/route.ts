import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { respondQuerySchema } from "@/lib/validators";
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

    const body = await request.json();
    const parsed = respondQuerySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid response payload." },
        { status: 400 }
      );
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("hospital_id, role")
      .eq("id", user.id)
      .single();

    if (!profile) {
      return NextResponse.json({ error: "Profile not found." }, { status: 403 });
    }

    const { data: queryRow } = await supabase
      .from("billing_queries")
      .select("id, hospital_id, status")
      .eq("id", parsed.data.query_id)
      .maybeSingle();

    if (!queryRow) {
      return NextResponse.json({ error: "Query not found or unauthorized." }, { status: 404 });
    }

    const { error: msgErr } = await supabase.from("billing_query_messages").insert({
      hospital_id: queryRow.hospital_id,
      query_id: queryRow.id,
      sender_id: user.id,
      message: parsed.data.message,
    });

    if (msgErr) {
      return NextResponse.json({ error: safeApiError(msgErr, "Not authorized to respond to this query.") }, { status: 403 });
    }

    // Billing/Admin can update status and resolution note
    if (["billing", "admin"].includes(profile.role)) {
      const nextStatus = parsed.data.status || "responded";
      await supabase
        .from("billing_queries")
        .update({
          status: nextStatus,
          resolution_note: parsed.data.resolution_note || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", queryRow.id);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to send response.") },
      { status: 500 }
    );
  }
}
