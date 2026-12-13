import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { postChargeSchema } from "@/lib/validators";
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
    const parsed = postChargeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid charge payload." },
        { status: 400 }
      );
    }

    // Call atomic PostgreSQL RPC — price is ALWAYS taken from the server catalogue,
    // department restrictions & costly procedure approvals are enforced in Postgres.
    const { data, error } = await supabase.rpc("post_charge", {
      p_admission_id: parsed.data.admission_id,
      p_service_id: parsed.data.service_id,
      p_quantity: parsed.data.quantity,
      p_idempotency_key: parsed.data.idempotency_key,
      p_notes: parsed.data.notes || "",
      p_estimate_id: parsed.data.estimate_id || null,
    });

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not post charge.") }, { status: 400 });
    }

    return NextResponse.json({ ok: true, event: data });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to post charge.") },
      { status: 500 }
    );
  }
}
