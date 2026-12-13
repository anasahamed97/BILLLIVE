import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { rupeesToPaise } from "@/lib/money";
import { safeApiError } from "@/lib/api-errors";

export async function PATCH(request: Request) {
  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const { service_id, price_rupees, reason } = await request.json();
    if (!service_id || !price_rupees) {
      return NextResponse.json(
        { error: "service_id and price_rupees are required." },
        { status: 400 }
      );
    }

    const pricePaise = rupeesToPaise(String(price_rupees));
    const { data, error } = await supabase.rpc("update_service_price", {
      p_service_id: service_id,
      p_new_price_paise: pricePaise,
      p_reason: reason || "Catalogue price update",
    });

    if (error) {
      return NextResponse.json({ error: safeApiError(error, "Could not update service price.") }, { status: 400 });
    }

    return NextResponse.json({ ok: true, service: data });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to update price.") },
      { status: 500 }
    );
  }
}
