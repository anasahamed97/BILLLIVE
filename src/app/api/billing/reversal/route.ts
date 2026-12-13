import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { postReversalSchema } from "@/lib/validators";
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
    const parsed = postReversalSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid reversal payload." },
        { status: 400 }
      );
    }

    const { data, error } = await supabase.rpc("post_reversal", {
      p_original_event_id: parsed.data.original_event_id,
      p_reason: parsed.data.reason,
      p_idempotency_key: parsed.data.idempotency_key,
    });

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not reverse charge.") }, { status: 400 });
    }

    return NextResponse.json({ ok: true, event: data });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to reverse charge.") },
      { status: 500 }
    );
  }
}
