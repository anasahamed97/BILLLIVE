import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { createServiceSchema } from "@/lib/validators";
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

    const { data: actor } = await supabase
      .from("profiles")
      .select("hospital_id, role")
      .eq("id", user.id)
      .single();

    if (!actor || actor.role !== "admin") {
      return NextResponse.json(
        { error: "Only hospital administrators can add catalogue services." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const parsed = createServiceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid service payload." },
        { status: 400 }
      );
    }

    const pricePaise = rupeesToPaise(parsed.data.price_rupees);
    const { data: svc, error } = await supabase
      .from("services")
      .insert({
        hospital_id: actor.hospital_id,
        department_id: parsed.data.department_id,
        code: parsed.data.code.toUpperCase(),
        service_name: parsed.data.service_name,
        description: parsed.data.description,
        category: parsed.data.category,
        current_price_paise: pricePaise,
        requires_approval: parsed.data.requires_approval,
        active: true,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not create catalogue service.") }, { status: 400 });
    }

    await supabase.from("service_price_history").insert({
      hospital_id: actor.hospital_id,
      service_id: svc.id,
      price_paise: pricePaise,
      changed_by: user.id,
      reason: "Initial catalogue creation",
    });

    return NextResponse.json({ ok: true, service: svc });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to create service.") },
      { status: 500 }
    );
  }
}
