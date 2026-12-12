import { redirect } from "next/navigation";
import { createServerSupabase } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import type { UserRole } from "@/lib/money";

export interface SessionProfile {
  id: string;
  hospital_id: string;
  department_id: string | null;
  full_name: string;
  email: string | null;
  phone_e164: string | null;
  role: UserRole;
  active: boolean;
  department_name?: string | null;
  hospital_name?: string | null;
}

export function homeRouteForRole(role: UserRole): string {
  switch (role) {
    case "admin":
      return "/admin/dashboard";
    case "billing":
      return "/billing/dashboard";
    case "staff":
      return "/staff/dashboard";
    case "patient":
      return "/patient/dashboard";
  }
}

export async function getSessionProfile(): Promise<SessionProfile | null> {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const { data: profile, error } = await supabase
    .from("profiles")
    .select(
      "id, hospital_id, department_id, full_name, email, phone_e164, role, active, departments(name), hospitals(name)"
    )
    .eq("id", user.id)
    .maybeSingle();

  if (error || !profile || !profile.active) return null;

  const deptRel = profile.departments as unknown as { name?: string } | null;
  const hospRel = profile.hospitals as unknown as { name?: string } | null;

  return {
    id: profile.id,
    hospital_id: profile.hospital_id,
    department_id: profile.department_id,
    full_name: profile.full_name,
    email: profile.email,
    phone_e164: profile.phone_e164,
    role: profile.role as UserRole,
    active: profile.active,
    department_name: deptRel?.name ?? null,
    hospital_name: hospRel?.name ?? null,
  };
}

export async function requireRole(allowedRoles: UserRole[]): Promise<SessionProfile> {
  const profile = await getSessionProfile();
  if (!profile) {
    redirect("/login");
  }
  if (!allowedRoles.includes(profile.role)) {
    redirect(homeRouteForRole(profile.role));
  }
  return profile;
}
