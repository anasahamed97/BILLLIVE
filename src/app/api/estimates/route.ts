import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { createEstimateSchema } from "@/lib/validators";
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
    const parsed = createEstimateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid estimate payload." },
        { status: 400 }
      );
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("hospital_id, role, department_id")
      .eq("id", user.id)
      .single();

    if (!profile || !["staff", "billing", "admin"].includes(profile.role)) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 403 });
    }

    if (profile.role === "staff" && profile.department_id !== parsed.data.department_id) {
      return NextResponse.json(
        { error: "Staff can only create cost estimates for their own department." },
        { status: 403 }
      );
    }

    const amountPaise = rupeesToPaise(parsed.data.estimated_amount_rupees);
    const expiresAt = new Date(
      Date.now() + parsed.data.validity_hours * 60 * 60 * 1000
    ).toISOString();

    const { data, error } = await supabase
      .from("procedure_estimates")
      .insert({
        hospital_id: profile.hospital_id,
        admission_id: parsed.data.admission_id,
        department_id: parsed.data.department_id,
        service_id: parsed.data.service_id || null,
        procedure_name: parsed.data.procedure_name,
        estimated_amount_paise: amountPaise,
        breakdown: parsed.data.breakdown,
        staff_explanation: parsed.data.staff_explanation,
        status: "pending",
        created_by: user.id,
        expires_at: expiresAt,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not create procedure estimate.") }, { status: 400 });
    }

    return NextResponse.json({ ok: true, estimate: data });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to create estimate.") },
      { status: 500 }
    );
  }
}
