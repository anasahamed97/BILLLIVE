"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  MessageSquareWarning,
  Plus,
  QrCode,
  Radio,
  Search,
  Undo2,
  UserPlus,
  Wallet,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeSync } from "@/lib/hooks/useRealtimeSync";
import {
  computeBillingSummary,
  computeChargeNetPaise,
  formatINR,
  type BillingEventType,
  type UserRole,
} from "@/lib/money";
import { QUERY_TYPE_LABELS } from "@/lib/validators";
import { formatDateOnly, formatDateTime, generateIdempotencyKey } from "@/lib/utils";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  Textarea,
} from "@/components/ui/primitives";

interface AdmissionItem {
  id: string;
  session_code: string;
  ward_label: string;
  admission_date: string;
  status: string;
  patient_id: string;
  department_id: string;
  patients?: { display_name?: string; patient_reference?: string; phone_e164?: string } | null;
  departments?: { name?: string } | null;
}

interface ServiceItem {
  id: string;
  department_id: string;
  code: string;
  service_name: string;
  category: string;
  current_price_paise: number;
  requires_approval: boolean;
  departments?: { name?: string } | null;
}

interface EventRow {
  id: string;
  admission_id: string;
  event_type: BillingEventType;
  reference_id: string;
  original_event_id: string | null;
  service_name: string;
  category: string;
  quantity: number;
  unit_price_paise: number;
  amount_paise: number;
  reason: string | null;
  created_at: string;
  departments?: { name?: string } | null;
}

interface QueryRow {
  id: string;
  admission_id: string;
  billing_event_id: string;
  query_type: keyof typeof QUERY_TYPE_LABELS;
  description: string;
  status: string;
  priority: string;
  resolution_note: string | null;
  created_at: string;
}

interface EstimateRow {
  id: string;
  admission_id: string;
  department_id: string;
  procedure_name: string;
  estimated_amount_paise: number;
  status: string;
  expires_at: string;
  created_at: string;
}

interface DepartmentItem {
  id: string;
  name: string;
}

export function StaffWorkspace({
  role,
  hospitalId,
  userDepartmentId,
  mode = "overview",
  initialAdmissionId,
}: {
  role: UserRole;
  hospitalId: string;
  userDepartmentId: string | null;
  mode?: "overview" | "patients" | "billing" | "queries" | "approvals" | "history";
  initialAdmissionId?: string;
}) {
  const [admissions, setAdmissions] = useState<AdmissionItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [queries, setQueries] = useState<QueryRow[]>([]);
  const [estimates, setEstimates] = useState<EstimateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedAdmissionId, setSelectedAdmissionId] = useState(initialAdmissionId || "");
  const [search, setSearch] = useState("");

  // Add charge form
  const [serviceId, setServiceId] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [chargeNotes, setChargeNotes] = useState("");
  const [estimateForCharge, setEstimateForCharge] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey("chg"));
  const [busy, setBusy] = useState(false);

  // Reversal modal
  const [reversalTarget, setReversalTarget] = useState<EventRow | null>(null);
  const [reversalReason, setReversalReason] = useState("");

  // Deposit & Refund forms
  const [depositRupees, setDepositRupees] = useState("5000");
  const [refundRupees, setRefundRupees] = useState("");
  const [refundReason, setRefundReason] = useState("");

  // Query response
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [replyStatus, setReplyStatus] = useState<Record<string, string>>({});

  // New Estimate form
  const [estName, setEstName] = useState("");
  const [estAmount, setEstAmount] = useState("");
  const [estExplain, setEstExplain] = useState("");
  const [estDept, setEstDept] = useState(userDepartmentId || "");

  // Emergency override modal
  const [overrideTarget, setOverrideTarget] = useState<EstimateRow | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  // QR modal
  const [qrResult, setQrResult] = useState<{ url: string; dataUrl: string; expires: string } | null>(null);

  // Register patient modal
  const [showNewPatient, setShowNewPatient] = useState(false);
  const [newPatName, setNewPatName] = useState("");
  const [newPatEmail, setNewPatEmail] = useState("");
  const [newPatPhone, setNewPatPhone] = useState("+91");
  const [newPatDept, setNewPatDept] = useState(userDepartmentId || "");
  const [newPatWard, setNewPatWard] = useState("General Ward");
  const [newPatDeposit, setNewPatDeposit] = useState("20000");

  const canReverseOrAdjust = role === "billing" || role === "admin";

  const fetchAll = useCallback(async () => {
    const supabase = createClient();
    try {
      const [admRes, deptRes, svcRes, evRes, qRes, estRes] = await Promise.all([
        supabase
          .from("admissions")
          .select("id, session_code, ward_label, admission_date, status, patient_id, department_id, patients(display_name, patient_reference, phone_e164), departments(name)")
          .eq("hospital_id", hospitalId)
          .order("admission_date", { ascending: false }),
        supabase
          .from("departments")
          .select("id, name")
          .eq("hospital_id", hospitalId)
          .order("name"),
        supabase
          .from("services")
          .select("id, department_id, code, service_name, category, current_price_paise, requires_approval, departments(name)")
          .eq("hospital_id", hospitalId)
          .eq("active", true)
          .order("service_name"),
        supabase
          .from("billing_events")
          .select("id, admission_id, event_type, reference_id, original_event_id, service_name, category, quantity, unit_price_paise, amount_paise, reason, created_at, departments(name)")
          .eq("hospital_id", hospitalId)
          .order("created_at", { ascending: false })
          .limit(200),
        supabase
          .from("billing_queries")
          .select("id, admission_id, billing_event_id, query_type, description, status, priority, resolution_note, created_at")
          .eq("hospital_id", hospitalId)
          .order("created_at", { ascending: false }),
        supabase
          .from("procedure_estimates")
          .select("id, admission_id, department_id, procedure_name, estimated_amount_paise, status, expires_at, created_at")
          .eq("hospital_id", hospitalId)
          .order("created_at", { ascending: false }),
      ]);

      const admList = (admRes.data || []) as unknown as AdmissionItem[];
      setAdmissions(admList);
      setDepartments((deptRes.data || []) as DepartmentItem[]);
      setServices((svcRes.data || []) as unknown as ServiceItem[]);
      setEvents((evRes.data || []) as unknown as EventRow[]);
      setQueries((qRes.data || []) as QueryRow[]);
      setEstimates((estRes.data || []) as EstimateRow[]);

      if (!selectedAdmissionId && admList.length > 0) {
        setSelectedAdmissionId(admList[0].id);
      }
      if (!estDept && (deptRes.data?.length || 0) > 0 && !userDepartmentId) {
        setEstDept(deptRes.data![0].id);
      }
      if (!newPatDept && (deptRes.data?.length || 0) > 0) {
        setNewPatDept(userDepartmentId || deptRes.data![0].id);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workspace data.");
    } finally {
      setLoading(false);
    }
  }, [hospitalId, selectedAdmissionId, userDepartmentId, estDept, newPatDept]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const rtStatus = useRealtimeSync({
    channelName: `hospital-staff-${hospitalId}`,
    hospitalId,
    onSync: fetchAll,
  });

  // Staff can ONLY post charges for their own department!
  const allowedServices = useMemo(() => {
    if (role === "staff" && userDepartmentId) {
      return services.filter((s) => s.department_id === userDepartmentId);
    }
    return services;
  }, [services, role, userDepartmentId]);

  const selectedAdmission = admissions.find((a) => a.id === selectedAdmissionId);
  const selectedEvents = useMemo(
    () => events.filter((e) => e.admission_id === selectedAdmissionId),
    [events, selectedAdmissionId]
  );
  const selectedSummary = useMemo(
    () => computeBillingSummary(selectedEvents),
    [selectedEvents]
  );
  const selectedService = allowedServices.find((s) => s.id === serviceId);
  const selectedAdmissionEstimates = useMemo(
    () => estimates.filter((e) => e.admission_id === selectedAdmissionId),
    [estimates, selectedAdmissionId]
  );

  // Chart data: charges by department
  const deptChartData = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of events) {
      if (ev.event_type === "CHARGE" || ev.event_type === "REVERSAL" || ev.event_type === "ADJUSTMENT") {
        const dName = ev.departments?.name || "Hospital";
        map.set(dName, (map.get(dName) || 0) + ev.amount_paise);
      }
    }
    return Array.from(map.entries()).map(([name, paise]) => ({
      name,
      rupees: Math.round(paise / 100),
    }));
  }, [events]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  async function handlePostCharge(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAdmissionId || !serviceId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/charge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          admission_id: selectedAdmissionId,
          service_id: serviceId,
          quantity: Number(quantity),
          notes: chargeNotes,
          idempotency_key: idempotencyKey,
          estimate_id: estimateForCharge || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Charge posting failed.");
      notify(`Posted ${data.event.reference_id} (${formatINR(data.event.amount_paise)})`);
      setChargeNotes("");
      setQuantity(1);
      setEstimateForCharge("");
      setIdempotencyKey(generateIdempotencyKey("chg"));
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to post charge.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmReversal(e: React.FormEvent) {
    e.preventDefault();
    if (!reversalTarget) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/reversal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          original_event_id: reversalTarget.id,
          reason: reversalReason.trim(),
          idempotency_key: generateIdempotencyKey("rev"),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reversal failed.");
      notify(`Reversed ${reversalTarget.reference_id} → ${data.event.reference_id}`);
      setReversalTarget(null);
      setReversalReason("");
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reverse charge.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeposit() {
    if (!selectedAdmissionId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/deposit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          admission_id: selectedAdmissionId,
          amount_rupees: depositRupees,
          note: "Deposit recorded at billing desk",
          idempotency_key: generateIdempotencyKey("dep"),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Deposit failed.");
      notify(`Deposit recorded: ${formatINR(data.event.amount_paise)}`);
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record deposit.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAdmissionId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          admission_id: selectedAdmissionId,
          amount_rupees: refundRupees,
          reason: refundReason.trim(),
          idempotency_key: generateIdempotencyKey("rfd"),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Refund failed.");
      notify(`Refund issued: ${formatINR(Math.abs(data.event.amount_paise))}`);
      setRefundRupees("");
      setRefundReason("");
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to issue refund.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReplyQuery(queryId: string) {
    const msg = (replyText[queryId] || "").trim();
    if (!msg) return;
    setBusy(true);
    try {
      const res = await fetch("/api/queries/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query_id: queryId,
          message: msg,
          status: replyStatus[queryId] || "responded",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to send response.");
      setReplyText((prev) => ({ ...prev, [queryId]: "" }));
      notify("Response sent to patient");
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to respond.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateEstimate(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAdmissionId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/estimates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          admission_id: selectedAdmissionId,
          department_id: role === "staff" && userDepartmentId ? userDepartmentId : estDept,
          procedure_name: estName,
          estimated_amount_rupees: estAmount,
          staff_explanation: estExplain,
          validity_hours: 48,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create estimate.");
      setEstName("");
      setEstAmount("");
      setEstExplain("");
      notify("Cost estimate sent to patient for acknowledgement");
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create estimate.");
    } finally {
      setBusy(false);
    }
  }

  async function handleEmergencyOverride(e: React.FormEvent) {
    e.preventDefault();
    if (!overrideTarget) return;
    setBusy(true);
    try {
      const res = await fetch("/api/estimates/override", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          estimate_id: overrideTarget.id,
          reason: overrideReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Override failed.");
      setOverrideTarget(null);
      setOverrideReason("");
      notify("Emergency override recorded permanently in audit log");
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Override failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateQr() {
    if (!selectedAdmissionId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/qr/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ admission_id: selectedAdmissionId, expires_hours: 24 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "QR creation failed.");
      setQrResult({ url: data.verify_url, dataUrl: data.qr_data_url, expires: data.expires_at });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create QR token.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRegisterPatient(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/admin/patients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          display_name: newPatName,
          email: newPatEmail,
          phone: newPatPhone,
          department_id: newPatDept,
          ward_label: newPatWard,
          initial_deposit_rupees: newPatDeposit,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Registration failed.");
      setShowNewPatient(false);
      setNewPatName("");
      setNewPatEmail("");
      notify(`Admitted ${data.patient.display_name} (${data.admission.session_code})`);
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register patient.");
    } finally {
      setBusy(false);
    }
  }

  const openQueriesCount = queries.filter((q) =>
    ["open", "under_review"].includes(q.status)
  ).length;
  const pendingEstCount = estimates.filter((e) => e.status === "pending").length;

  const filteredAdmissions = admissions.filter((a) => {
    if (!search.trim()) return true;
    const hay = `${a.patients?.display_name || ""} ${a.session_code} ${a.patients?.patient_reference || ""} ${a.departments?.name || ""}`.toLowerCase();
    return hay.includes(search.toLowerCase());
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              {role === "billing" ? "Billing Desk Operations" : "Department Staff Workspace"}
            </h1>
            <Badge variant={rtStatus === "live" ? "emerald" : "amber"}>
              <Radio className="h-3 w-3" />
              {rtStatus === "live" ? "Live" : rtStatus}
            </Badge>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {role === "staff"
              ? "Scoped strictly to your assigned department for posting charges. Reversals require the Billing Desk."
              : "Full hospital billing review, deposit recording, linked reversals, and dispute resolution."}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canReverseOrAdjust && (
            <Button size="sm" variant="outline" onClick={() => setShowNewPatient(true)}>
              <UserPlus className="h-3.5 w-3.5" />
              Register Admission
            </Button>
          )}
          {selectedAdmissionId && (
            <Button size="sm" variant="outline" onClick={handleGenerateQr} disabled={busy}>
              <QrCode className="h-3.5 w-3.5" />
              Generate QR Token
            </Button>
          )}
        </div>
      </div>

      {toast && (
        <div className="rounded-md border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-900 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-teal-700" />
          {toast}
        </div>
      )}

      {error && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* KPI Summary */}
      {mode === "overview" && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Active Admissions
              </div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {admissions.filter((a) => a.status === "active").length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Open Queries
              </div>
              <div className="mt-1.5 text-2xl font-bold text-amber-700 tabular-nums">
                {openQueriesCount}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Pending Approvals
              </div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {pendingEstCount}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Posted Events
              </div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {events.length}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Department Chart */}
      {mode === "overview" && deptChartData.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Net Charges by Department (₹)</CardTitle>
          </CardHeader>
          <CardContent className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deptChartData}>
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip formatter={(val: number) => `₹${val.toLocaleString("en-IN")}`} />
                <Bar dataKey="rupees" fill="#0f766e" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* Active Patient Selector + Add Charge Form */}
      {(mode === "overview" || mode === "billing") && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Add Charge Form */}
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-teal-700" />
                Post Catalogue Charge
              </CardTitle>
              <p className="text-[11px] text-slate-500">
                Price is always taken from the hospital catalogue on the server (integer paise). Double clicks are blocked by idempotency keys.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              <form onSubmit={handlePostCharge} className="space-y-3">
                <div>
                  <Label>Patient Admission</Label>
                  <Select
                    value={selectedAdmissionId}
                    onChange={(e) => setSelectedAdmissionId(e.target.value)}
                    required
                  >
                    <option value="">Select active patient…</option>
                    {admissions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.patients?.display_name} ({a.session_code})
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <Label>
                    Service from Catalogue{" "}
                    {role === "staff" && "(Your Dept Only)"}
                  </Label>
                  <Select
                    value={serviceId}
                    onChange={(e) => setServiceId(e.target.value)}
                    required
                  >
                    <option value="">Select service…</option>
                    {allowedServices.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.service_name} — {formatINR(s.current_price_paise)}
                        {s.requires_approval ? " (Approval req.)" : ""}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Quantity</Label>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={quantity}
                      onChange={(e) => setQuantity(Number(e.target.value))}
                      required
                    />
                  </div>
                  <div>
                    <Label>Est. Total (Server-verified)</Label>
                    <div className="h-10 rounded-md border border-slate-200 bg-slate-50 px-3 flex items-center text-sm font-bold text-slate-900 tabular-nums">
                      {selectedService
                        ? formatINR(selectedService.current_price_paise * quantity)
                        : "—"}
                    </div>
                  </div>
                </div>

                {selectedService && selectedService.requires_approval && (
                  <div>
                    <Label>Linked Approved Estimate / Override</Label>
                    <Select
                      value={estimateForCharge}
                      onChange={(e) => setEstimateForCharge(e.target.value)}
                    >
                      <option value="">Select acknowledged estimate…</option>
                      {selectedAdmissionEstimates.map((est) => (
                        <option key={est.id} value={est.id}>
                          {est.procedure_name} ({est.status})
                        </option>
                      ))}
                    </Select>
                  </div>
                )}

                <div>
                  <Label>Notes (optional)</Label>
                  <Input
                    placeholder="Order reference or bedside note"
                    value={chargeNotes}
                    onChange={(e) => setChargeNotes(e.target.value)}
                  />
                </div>

                <Button type="submit" className="w-full" disabled={busy || !serviceId || !selectedAdmissionId}>
                  {busy ? "Posting securely…" : "Confirm & Post Charge"}
                </Button>
              </form>

              {canReverseOrAdjust && selectedAdmissionId && (
                <>
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <Label className="mb-0">Record Advance Deposit (₹)</Label>
                    <div className="flex gap-2">
                      <Input
                        type="text"
                        value={depositRupees}
                        onChange={(e) => setDepositRupees(e.target.value)}
                      />
                      <Button type="button" variant="outline" onClick={handleDeposit} disabled={busy}>
                        <Wallet className="h-4 w-4" />
                        Deposit
                      </Button>
                    </div>
                  </div>

                  <form onSubmit={handleRefund} className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="mb-0">Issue Deposit Refund (₹)</Label>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        Unused: {formatINR(selectedSummary.remaining_deposit_paise)}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <Input
                        type="text"
                        placeholder="Amount (₹)"
                        value={refundRupees}
                        onChange={(e) => setRefundRupees(e.target.value)}
                        required
                      />
                      <Button
                        type="submit"
                        variant="outline"
                        disabled={busy || !refundRupees.trim() || refundReason.trim().length < 5}
                      >
                        <Undo2 className="h-4 w-4" />
                        Refund
                      </Button>
                    </div>
                    <Input
                      type="text"
                      placeholder="Mandatory refund reason (min 5 chars)"
                      value={refundReason}
                      onChange={(e) => setRefundReason(e.target.value)}
                      minLength={5}
                      required
                    />
                  </form>
                </>
              )}
            </CardContent>
          </Card>

          {/* Selected Admission Ledger */}
          <Card className="lg:col-span-7">
            <CardHeader>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <CardTitle>
                  {selectedAdmission
                    ? `${selectedAdmission.patients?.display_name} — Immutable Ledger`
                    : "Select a patient admission"}
                </CardTitle>
                {selectedAdmission && (
                  <div className="text-right">
                    <div className="text-xs text-slate-500">Net Bill</div>
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {formatINR(selectedSummary.net_bill_paise)}
                    </div>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {selectedEvents.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No billing events recorded for this admission yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-[440px] overflow-y-auto pr-1">
                  {selectedEvents.map((ev) => {
                    const netInfo =
                      ev.event_type === "CHARGE"
                        ? computeChargeNetPaise(ev.id, ev.amount_paise, selectedEvents)
                        : null;
                    return (
                      <div key={ev.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`text-sm font-medium ${
                                netInfo?.isReversed ? "line-through text-slate-400" : "text-slate-900"
                              }`}
                            >
                              {ev.service_name}
                            </span>
                            <Badge
                              variant={
                                ev.event_type === "DEPOSIT"
                                  ? "emerald"
                                  : ev.event_type === "REVERSAL"
                                  ? "rose"
                                  : "neutral"
                              }
                            >
                              {ev.event_type}
                            </Badge>
                            {netInfo?.isReversed && <Badge variant="rose">Reversed</Badge>}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {ev.reference_id} · {formatDateTime(ev.created_at)}
                            {ev.reason ? ` · Reason: ${ev.reason}` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-sm font-bold tabular-nums ${
                              ev.amount_paise < 0
                                ? "text-rose-700"
                                : ev.event_type === "DEPOSIT"
                                ? "text-emerald-700"
                                : "text-slate-900"
                            }`}
                          >
                            {formatINR(ev.amount_paise, { showSign: ev.event_type !== "CHARGE" })}
                          </span>
                          {canReverseOrAdjust &&
                            ev.event_type === "CHARGE" &&
                            !netInfo?.isReversed && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setReversalTarget(ev)}
                              >
                                <Undo2 className="h-3.5 w-3.5" />
                                Reverse
                              </Button>
                            )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Patient List */}
      {mode === "patients" && (
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle>Hospital Admissions</CardTitle>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <Input
                  className="h-8 pl-8 text-xs w-60"
                  placeholder="Search name, ID, dept…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-2 pr-4">Patient</th>
                  <th className="py-2 pr-4">Session</th>
                  <th className="py-2 pr-4">Department</th>
                  <th className="py-2 pr-4">Admitted</th>
                  <th className="py-2 pr-4 text-right">Net Bill</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAdmissions.map((a) => {
                  const sum = computeBillingSummary(events.filter((e) => e.admission_id === a.id));
                  return (
                    <tr key={a.id}>
                      <td className="py-3 pr-4 font-medium text-slate-900">
                        {a.patients?.display_name}
                        <div className="text-[11px] text-slate-500">{a.patients?.patient_reference}</div>
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600">{a.session_code}</td>
                      <td className="py-3 pr-4 text-xs text-slate-600">{a.departments?.name}</td>
                      <td className="py-3 pr-4 text-xs text-slate-600">{formatDateOnly(a.admission_date)}</td>
                      <td className="py-3 pr-4 text-right font-semibold tabular-nums">
                        {formatINR(sum.net_bill_paise)}
                      </td>
                      <td className="py-3 text-right">
                        <Link href={`/staff/patients/${a.id}`}>
                          <Button size="sm" variant="outline">Open</Button>
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Dispute Inbox */}
      {(mode === "overview" || mode === "queries") && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageSquareWarning className="h-4 w-4 text-teal-700" />
              Patient Dispute & Query Inbox
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {queries.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                No patient billing queries open.
              </div>
            ) : (
              queries.map((q) => {
                const ev = events.find((e) => e.id === q.billing_event_id);
                const adm = admissions.find((a) => a.id === q.admission_id);
                return (
                  <div key={q.id} className="rounded-md border border-slate-200 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900">
                          {adm?.patients?.display_name || "Patient"} —{" "}
                          {QUERY_TYPE_LABELS[q.query_type] || q.query_type}
                        </span>
                        <Badge variant={q.priority === "high" ? "rose" : "amber"}>
                          {q.status.replace("_", " ")}
                        </Badge>
                      </div>
                      <span className="text-[11px] text-slate-500">{formatDateTime(q.created_at)}</span>
                    </div>
                    {ev && (
                      <div className="text-xs text-slate-600">
                        Charge: <strong>{ev.service_name}</strong> ({ev.reference_id}) ·{" "}
                        {formatINR(ev.amount_paise)}
                      </div>
                    )}
                    {q.description && (
                      <p className="text-xs text-slate-700 bg-slate-50 rounded p-2.5 border border-slate-100">
                        {q.description}
                      </p>
                    )}
                    {canReverseOrAdjust && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <Input
                          placeholder="Write billing desk explanation…"
                          value={replyText[q.id] || ""}
                          onChange={(e) =>
                            setReplyText((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                        />
                        <Select
                          className="sm:w-36"
                          value={replyStatus[q.id] || "responded"}
                          onChange={(e) =>
                            setReplyStatus((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                        >
                          <option value="under_review">Under review</option>
                          <option value="responded">Responded</option>
                          <option value="resolved">Resolved</option>
                          <option value="closed">Closed</option>
                        </Select>
                        <Button size="sm" onClick={() => handleReplyQuery(q.id)} disabled={busy}>
                          Send
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {/* Procedure Cost Estimates & Emergency Overrides */}
      {mode === "approvals" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-teal-700" />
                Create Cost Estimate Request
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateEstimate} className="space-y-3">
                <div>
                  <Label>Patient Admission</Label>
                  <Select value={selectedAdmissionId} onChange={(e) => setSelectedAdmissionId(e.target.value)} required>
                    {admissions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.patients?.display_name} ({a.session_code})
                      </option>
                    ))}
                  </Select>
                </div>
                {role !== "staff" && (
                  <div>
                    <Label>Department</Label>
                    <Select value={estDept} onChange={(e) => setEstDept(e.target.value)} required>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </Select>
                  </div>
                )}
                <div>
                  <Label>Procedure Name</Label>
                  <Input value={estName} onChange={(e) => setEstName(e.target.value)} placeholder="e.g. MRI Brain (Contrast)" required />
                </div>
                <div>
                  <Label>Estimated Amount (₹)</Label>
                  <Input value={estAmount} onChange={(e) => setEstAmount(e.target.value)} placeholder="9500" required />
                </div>
                <div>
                  <Label>Explanation for Patient</Label>
                  <Textarea value={estExplain} onChange={(e) => setEstExplain(e.target.value)} placeholder="Non-emergency planned diagnostic scan." />
                </div>
                <Button type="submit" className="w-full" disabled={busy}>
                  Send for Patient Acknowledgement
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-7">
            <CardHeader>
              <CardTitle>Submitted Procedure Estimates</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {estimates.map((est) => {
                const adm = admissions.find((a) => a.id === est.admission_id);
                return (
                  <div key={est.id} className="rounded-md border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-slate-900">{est.procedure_name}</span>
                        <Badge variant={est.status === "acknowledged" ? "emerald" : est.status === "overridden" ? "rose" : "amber"}>
                          {est.status}
                        </Badge>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {adm?.patients?.display_name} · Valid until {formatDateTime(est.expires_at)}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-sm tabular-nums">
                        {formatINR(est.estimated_amount_paise)}
                      </span>
                      {est.status === "pending" && (
                        <Button size="sm" variant="danger" onClick={() => setOverrideTarget(est)}>
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Emergency Override
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      )}

      {/* History */}
      {mode === "history" && (
        <Card>
          <CardHeader>
            <CardTitle>Immutable Billing Event Stream (Hospital-Wide)</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-slate-100">
            {events.map((ev) => (
              <div key={ev.id} className="py-2.5 flex items-center justify-between text-xs gap-2">
                <div>
                  <span className="font-semibold text-slate-900">{ev.reference_id}</span> ·{" "}
                  <span>{ev.service_name}</span> ·{" "}
                  <span className="text-slate-500">{formatDateTime(ev.created_at)}</span>
                  {ev.reason && <div className="text-rose-700 mt-0.5">Reason: {ev.reason}</div>}
                </div>
                <div className="font-bold tabular-nums">{formatINR(ev.amount_paise, { showSign: ev.event_type !== "CHARGE" })}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Reversal Modal */}
      {reversalTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 space-y-4 border border-slate-200 shadow-xl">
            <div>
              <h3 className="text-base font-bold text-slate-900">Post Full Reversal</h3>
              <p className="text-xs text-slate-500 mt-1">
                Original charge <strong>{reversalTarget.reference_id}</strong> ({formatINR(reversalTarget.amount_paise)}) will remain permanently visible. A linked reversal row will be inserted.
              </p>
            </div>
            <form onSubmit={handleConfirmReversal} className="space-y-3">
              <div>
                <Label>Mandatory Reversal Reason</Label>
                <Textarea
                  placeholder="e.g. Verified duplicate laboratory order placed in error."
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  required
                  minLength={5}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setReversalTarget(null)}>Cancel</Button>
                <Button type="submit" variant="danger" disabled={busy || reversalReason.trim().length < 5}>
                  Confirm Reversal
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Emergency Override Modal */}
      {overrideTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 space-y-4 border border-slate-200 shadow-xl">
            <div>
              <h3 className="text-base font-bold text-rose-700">Emergency Override</h3>
              <p className="text-xs text-slate-600 mt-1">
                Emergency care is never blocked by app approval. Recording an override permanently logs your identity, timestamp, and reason.
              </p>
            </div>
            <form onSubmit={handleEmergencyOverride} className="space-y-3">
              <div>
                <Label>Mandatory Clinical / Operational Reason (min 10 chars)</Label>
                <Textarea
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="e.g. Acute cardiac event requiring immediate coronary angiography per Dr. Rao."
                  required
                  minLength={10}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setOverrideTarget(null)}>Cancel</Button>
                <Button type="submit" variant="danger" disabled={busy || overrideReason.trim().length < 10}>
                  Log Emergency Override
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QR Result Modal */}
      {qrResult && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-lg bg-white p-5 space-y-4 text-center border border-slate-200 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Expiring QR Access Token</h3>
            <p className="text-xs text-slate-500">
              Contains only a random token hash — zero patient or billing data. Requires OTP verification.
            </p>
            <img src={qrResult.dataUrl} alt="Secure QR Token" className="mx-auto rounded border border-slate-200" />
            <div className="text-[11px] font-mono bg-slate-100 p-2 rounded break-all">{qrResult.url}</div>
            <div className="text-[11px] text-slate-500">Expires: {formatDateTime(qrResult.expires)}</div>
            <Button className="w-full" onClick={() => setQrResult(null)}>Close</Button>
          </div>
        </div>
      )}

      {/* Register New Patient Admission Modal */}
      {showNewPatient && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 space-y-4 border border-slate-200 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Register Patient Admission</h3>
            <form onSubmit={handleRegisterPatient} className="space-y-3">
              <div>
                <Label>Patient Display Name</Label>
                <Input value={newPatName} onChange={(e) => setNewPatName(e.target.value)} required />
              </div>
              <div>
                <Label>Patient Email (for OTP login)</Label>
                <Input type="email" value={newPatEmail} onChange={(e) => setNewPatEmail(e.target.value)} placeholder="patient@example.com" required />
              </div>
              <div>
                <Label>Mobile Number (contact info)</Label>
                <Input value={newPatPhone} onChange={(e) => setNewPatPhone(e.target.value)} required />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Department</Label>
                  <Select value={newPatDept} onChange={(e) => setNewPatDept(e.target.value)} required>
                    {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </Select>
                </div>
                <div>
                  <Label>Initial Deposit (₹)</Label>
                  <Input value={newPatDeposit} onChange={(e) => setNewPatDeposit(e.target.value)} required />
                </div>
              </div>
              <div>
                <Label>Ward / Bed Label</Label>
                <Input value={newPatWard} onChange={(e) => setNewPatWard(e.target.value)} required />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setShowNewPatient(false)}>Cancel</Button>
                <Button type="submit" disabled={busy}>Register & Admit</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
