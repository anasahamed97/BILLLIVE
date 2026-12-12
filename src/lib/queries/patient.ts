import { createServerSupabase } from "@/lib/supabase/server";
import type { PatientAdmissionInfo } from "@/components/patient/PatientLivePortal";

export async function loadPatientAdmission(userId: string): Promise<PatientAdmissionInfo | null> {
  const supabase = await createServerSupabase();
  const { data: patient } = await supabase
    .from("patients")
    .select("id, display_name, patient_reference, hospitals(name)")
    .eq("profile_id", userId)
    .maybeSingle();

  if (!patient) return null;

  const { data: adm } = await supabase
    .from("admissions")
    .select("id, session_code, ward_label, admission_date, status, departments(name)")
    .eq("patient_id", patient.id)
    .order("admission_date", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!adm) return null;

  const hosp = patient.hospitals as unknown as { name?: string } | null;
  const dept = adm.departments as unknown as { name?: string } | null;

  return {
    id: adm.id,
    session_code: adm.session_code,
    ward_label: adm.ward_label,
    admission_date: adm.admission_date,
    status: adm.status,
    patient_name: patient.display_name,
    patient_reference: patient.patient_reference,
    hospital_name: hosp?.name || "Hospital",
    department_name: dept?.name || "General",
  };
}
