import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { createQuerySchema } from "@/lib/validators";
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
    const parsed = createQuerySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid query payload." },
        { status: 400 }
      );
    }

    // Look up patient profile & verify ownership of admission
    const { data: patient } = await supabase
      .from("patients")
      .select("id, hospital_id")
      .eq("profile_id", user.id)
      .maybeSingle();

    if (!patient) {
      return NextResponse.json(
        { error: "Only registered patients can raise billing queries." },
        { status: 403 }
      );
    }

    const { data: query, error } = await supabase
      .from("billing_queries")
      .insert({
        hospital_id: patient.hospital_id,
        admission_id: parsed.data.admission_id,
        billing_event_id: parsed.data.billing_event_id,
        patient_id: patient.id,
        query_type: parsed.data.query_type,
        description: parsed.data.description,
        priority: parsed.data.query_type === "possible_duplicate" ? "high" : "normal",
        status: "open",
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not create billing query.") }, { status: 400 });
    }

    if (parsed.data.description) {
      await supabase.from("billing_query_messages").insert({
        hospital_id: patient.hospital_id,
        query_id: query.id,
        sender_id: user.id,
        message: parsed.data.description,
      });
    }

    return NextResponse.json({ ok: true, query });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to create billing query.") },
      { status: 500 }
    );
  }
}
