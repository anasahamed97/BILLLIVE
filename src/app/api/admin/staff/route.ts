import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createStaffSchema } from "@/lib/validators";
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
        { error: "Only hospital administrators can create staff or billing accounts." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const parsed = createStaffSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid account payload." },
        { status: 400 }
      );
    }

    if (parsed.data.role === "staff" && !parsed.data.department_id) {
      return NextResponse.json(
        { error: "Department assignment is mandatory for staff accounts." },
        { status: 400 }
      );
    }

    const admin = createAdminSupabase();
    const { data: createdAuth, error: authErr } = await admin.auth.admin.createUser({
      email: parsed.data.email,
      password: parsed.data.password,
      email_confirm: true,
      user_metadata: { full_name: parsed.data.full_name },
    });

    if (authErr || !createdAuth.user) {
      return NextResponse.json(
        { error: safeApiError(authErr, "Failed to create auth user.") },
        { status: 400 }
      );
    }

    const { data: profile, error: profErr } = await admin
      .from("profiles")
      .insert({
        id: createdAuth.user.id,
        hospital_id: actor.hospital_id,
        department_id: parsed.data.role === "staff" ? parsed.data.department_id : null,
        full_name: parsed.data.full_name,
        email: parsed.data.email,
        role: parsed.data.role,
        active: true,
      })
      .select()
      .single();

    if (profErr) {
      await admin.auth.admin.deleteUser(createdAuth.user.id);
      return NextResponse.json({ error: safeApiError(profErr, "Failed to save staff profile.") }, { status: 400 });
    }

    await admin.from("audit_events").insert({
      hospital_id: actor.hospital_id,
      actor_id: user.id,
      action: "STAFF_ACCOUNT_CREATED",
      entity_type: "profile",
      entity_id: profile.id,
      new_state: {
        email: profile.email,
        role: profile.role,
        department_id: profile.department_id,
      },
      reason: "Created by hospital administrator",
    });

    return NextResponse.json({ ok: true, profile });
  } catch (err) {
    return NextResponse.json(
      { error: safeApiError(err, "Failed to create staff account.") },
      { status: 500 }
    );
  }
}
