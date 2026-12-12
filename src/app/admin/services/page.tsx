import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/layout/AppShell";
import { AdminWorkspace } from "@/components/admin/AdminWorkspace";

export default async function AdminServicesPage() {
  const profile = await requireRole(["admin"]);
  return (
    <AppShell role={profile.role} userName={profile.full_name} hospitalName={profile.hospital_name}>
      <AdminWorkspace hospitalId={profile.hospital_id} mode="services" />
    </AppShell>
  );
}
