import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { respondEstimateSchema } from "@/lib/validators";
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
    const parsed = respondEstimateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid response payload." },
        { status: 400 }
      );
    }

    const { data, error } = await supabase.rpc("respond_to_estimate", {
      p_estimate_id: parsed.data.estimate_id,
      p_status: parsed.data.acknowledgement_status,
      p_message: parsed.data.clarification_message || null,
    });

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not record acknowledgement.") }, { status: 400 });
    }

    return NextResponse.json({ ok: true, acknowledgement: data });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to record response.") },
      { status: 500 }
    );
  }
}
