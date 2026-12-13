import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { recordDepositSchema } from "@/lib/validators";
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
    const parsed = recordDepositSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid deposit payload." },
        { status: 400 }
      );
    }

    const amountPaise = rupeesToPaise(parsed.data.amount_rupees);
    const { data, error } = await supabase.rpc("record_deposit", {
      p_admission_id: parsed.data.admission_id,
      p_amount_paise: amountPaise,
      p_note: parsed.data.note || "",
      p_idempotency_key: parsed.data.idempotency_key,
    });

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not record deposit.") }, { status: 400 });
    }

    return NextResponse.json({ ok: true, event: data });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to record deposit.") },
      { status: 500 }
    );
  }
}
