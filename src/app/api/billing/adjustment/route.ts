import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { postAdjustmentSchema } from "@/lib/validators";
import { rupeesToPaise } from "@/lib/money";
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
    const parsed = postAdjustmentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid adjustment payload." },
        { status: 400 }
      );
    }

    const amountPaise = rupeesToPaise(parsed.data.adjustment_amount_rupees);
    const { data, error } = await supabase.rpc("post_adjustment", {
      p_original_event_id: parsed.data.original_event_id,
      p_adjustment_amount_paise: amountPaise,
      p_reason: parsed.data.reason,
      p_idempotency_key: parsed.data.idempotency_key,
    });

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not post adjustment.") }, { status: 400 });
    }

    return NextResponse.json({ ok: true, event: data });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to post adjustment.") },
      { status: 500 }
    );
  }
}
