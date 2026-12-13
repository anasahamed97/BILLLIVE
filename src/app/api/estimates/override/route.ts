import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { emergencyOverrideSchema } from "@/lib/validators";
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
    const parsed = emergencyOverrideSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid override payload." },
        { status: 400 }
      );
    }

    const { data, error } = await supabase.rpc("record_emergency_override", {
      p_estimate_id: parsed.data.estimate_id,
      p_reason: parsed.data.reason,
    });

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not record emergency override.") }, { status: 400 });
    }

    return NextResponse.json({ ok: true, override: data });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to record emergency override.") },
      { status: 500 }
    );
  }
}
