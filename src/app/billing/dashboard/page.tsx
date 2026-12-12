import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/layout/AppShell";
import { StaffWorkspace } from "@/components/staff/StaffWorkspace";

export default async function BillingDashboardPage() {
  const profile = await requireRole(["billing", "admin"]);
  return (
    <AppShell role={profile.role} userName={profile.full_name} hospitalName={profile.hospital_name}>
      <StaffWorkspace role={profile.role} hospitalId={profile.hospital_id} userDepartmentId={null} mode="overview" />
    </AppShell>
  );
}
