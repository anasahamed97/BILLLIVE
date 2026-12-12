import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/layout/AppShell";
import { StaffWorkspace } from "@/components/staff/StaffWorkspace";

export default async function StaffApprovalsPage() {
  const profile = await requireRole(["staff", "billing", "admin"]);
  return (
    <AppShell role={profile.role} userName={profile.full_name} hospitalName={profile.hospital_name} departmentName={profile.department_name}>
      <StaffWorkspace role={profile.role} hospitalId={profile.hospital_id} userDepartmentId={profile.department_id} mode="approvals" />
    </AppShell>
  );
}
