import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/layout/AppShell";
import { PatientLivePortal } from "@/components/patient/PatientLivePortal";
import { loadPatientAdmission } from "@/lib/queries/patient";

export default async function PatientApprovalsPage() {
  const profile = await requireRole(["patient"]);
  const admission = await loadPatientAdmission(profile.id);
  return (
    <AppShell role={profile.role} userName={profile.full_name} hospitalName={profile.hospital_name}>
      {admission ? <PatientLivePortal admission={admission} mode="approvals" currentUserId={profile.id} /> : <div className="p-8 text-center text-sm text-slate-600">No active admission found.</div>}
    </AppShell>
  );
}
