"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2, CheckCircle2, ListChecks, Plus, ShieldCheck, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatINR } from "@/lib/money";
import { formatDateTime } from "@/lib/utils";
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
} from "@/components/ui/primitives";

interface ProfileRow {
  id: string;
  full_name: string;
  email: string | null;
  role: string;
  active: boolean;
  department_id: string | null;
  departments?: { name?: string } | null;
}

interface DeptRow {
  id: string;
  name: string;
  code: string;
  created_at: string;
}

interface ServiceRow {
  id: string;
  code: string;
  service_name: string;
  category: string;
  current_price_paise: number;
  requires_approval: boolean;
  active: boolean;
  departments?: { name?: string } | null;
}

interface AuditRow {
  id: string;
  action: string;
  entity_type: string;
  reason: string | null;
  created_at: string;
  new_state: Record<string, unknown> | null;
}

export function AdminWorkspace({
  hospitalId,
  mode = "overview",
}: {
  hospitalId: string;
  mode?: "overview" | "staff" | "departments" | "services" | "audit" | "settings";
}) {
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [departments, setDepartments] = useState<DeptRow[]>([]);
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [thresholdPaise, setThresholdPaise] = useState(500000);
  const [hospitalName, setHospitalName] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create staff form
  const [stName, setStName] = useState("");
  const [stEmail, setStEmail] = useState("");
  const [stPassword, setStPassword] = useState("");
  const [stRole, setStRole] = useState<"staff" | "billing" | "admin">("staff");
  const [stDept, setStDept] = useState("");

  // Create department form
  const [deptName, setDeptName] = useState("");
  const [deptCode, setDeptCode] = useState("");

  // Create service form
  const [svcName, setSvcName] = useState("");
  const [svcCode, setSvcCode] = useState("");
  const [svcCategory, setSvcCategory] = useState("Diagnostics");
  const [svcPrice, setSvcPrice] = useState("");
  const [svcDept, setSvcDept] = useState("");
  const [svcApproval, setSvcApproval] = useState(false);

  // Inline price edit
  const [priceDraft, setPriceDraft] = useState<Record<string, string>>({});

  const fetchAll = useCallback(async () => {
    const supabase = createClient();
    const [hospRes, profRes, deptRes, svcRes, audRes] = await Promise.all([
      supabase.from("hospitals").select("name, approval_threshold_paise").eq("id", hospitalId).single(),
      supabase.from("profiles").select("id, full_name, email, role, active, department_id, departments(name)").eq("hospital_id", hospitalId).order("role"),
      supabase.from("departments").select("id, name, code, created_at").eq("hospital_id", hospitalId).order("name"),
      supabase.from("services").select("id, code, service_name, category, current_price_paise, requires_approval, active, departments(name)").eq("hospital_id", hospitalId).order("service_name"),
      supabase.from("audit_events").select("id, action, entity_type, reason, created_at, new_state").eq("hospital_id", hospitalId).order("created_at", { ascending: false }).limit(100),
    ]);

    if (hospRes.data) {
      setHospitalName(hospRes.data.name);
      setThresholdPaise(hospRes.data.approval_threshold_paise);
    }
    setProfiles((profRes.data || []) as unknown as ProfileRow[]);
    const depts = (deptRes.data || []) as DeptRow[];
    setDepartments(depts);
    if (!stDept && depts.length > 0) setStDept(depts[0].id);
    if (!svcDept && depts.length > 0) setSvcDept(depts[0].id);
    setServices((svcRes.data || []) as unknown as ServiceRow[]);
    setAuditLogs((audRes.data || []) as unknown as AuditRow[]);
  }, [hospitalId, stDept, svcDept]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  async function handleCreateStaff(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: stName,
          email: stEmail,
          password: stPassword,
          role: stRole,
          department_id: stRole === "staff" ? stDept : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create account.");
      setStName("");
      setStEmail("");
      setStPassword("");
      notify(`Created ${stRole} account for ${data.profile.email}`);
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create staff account.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateDept(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase.from("departments").insert({
        hospital_id: hospitalId,
        name: deptName.trim(),
        code: deptCode.trim().toUpperCase(),
      });
      if (err) throw err;
      setDeptName("");
      setDeptCode("");
      notify("Department added");
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add department.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateService(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          department_id: svcDept,
          code: svcCode,
          service_name: svcName,
          category: svcCategory,
          price_rupees: svcPrice,
          requires_approval: svcApproval,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add service.");
      setSvcName("");
      setSvcCode("");
      setSvcPrice("");
      setSvcApproval(false);
      notify(`Added service ${data.service.service_name}`);
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create service.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdatePrice(serviceId: string) {
    const val = (priceDraft[serviceId] || "").trim();
    if (!val) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/services/price", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          service_id: serviceId,
          price_rupees: val,
          reason: "Admin catalogue price revision",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Price update failed.");
      setPriceDraft((prev) => ({ ...prev, [serviceId]: "" }));
      notify("Price updated — historical charges remain untouched with their original snapshot.");
      await fetchAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update price.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
          Hospital Administrator Console
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          {hospitalName} · Manage staff & billing accounts (no public sign-up), departments, price list, and append-only audit logs.
        </p>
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

      {mode === "overview" && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-5">
              <div className="text-[11px] uppercase font-medium text-slate-500">Accounts</div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{profiles.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="text-[11px] uppercase font-medium text-slate-500">Departments</div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{departments.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="text-[11px] uppercase font-medium text-slate-500">Catalogue Services</div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{services.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="text-[11px] uppercase font-medium text-slate-500">Approval Threshold</div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{formatINR(thresholdPaise, { hideZeroPaise: true })}</div>
            </CardContent>
          </Card>
        </div>
      )}

      {(mode === "overview" || mode === "staff") && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-teal-700" />
                Create Staff / Billing Account
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateStaff} className="space-y-3">
                <div>
                  <Label>Full Name</Label>
                  <Input value={stName} onChange={(e) => setStName(e.target.value)} required />
                </div>
                <div>
                  <Label>Email</Label>
                  <Input type="email" value={stEmail} onChange={(e) => setStEmail(e.target.value)} required />
                </div>
                <div>
                  <Label>Initial Password</Label>
                  <Input type="password" value={stPassword} onChange={(e) => setStPassword(e.target.value)} minLength={8} required />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Role</Label>
                    <Select value={stRole} onChange={(e) => setStRole(e.target.value as "staff" | "billing" | "admin")}>
                      <option value="staff">Staff (Dept Scoped)</option>
                      <option value="billing">Billing Desk</option>
                      <option value="admin">Admin</option>
                    </Select>
                  </div>
                  {stRole === "staff" && (
                    <div>
                      <Label>Department</Label>
                      <Select value={stDept} onChange={(e) => setStDept(e.target.value)} required disabled={departments.length === 0}>
                        {departments.length === 0 ? (
                          <option value="">Create a department first</option>
                        ) : (
                          departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)
                        )}
                      </Select>
                    </div>
                  )}
                </div>
                {stRole === "staff" && departments.length === 0 && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                    Create at least one department under <strong>Departments</strong> before adding department-scoped staff.
                  </p>
                )}
                <Button type="submit" className="w-full" disabled={busy || (stRole === "staff" && departments.length === 0)}>Create Account</Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-7">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-4 w-4 text-teal-700" />
                Authorized Hospital Accounts
              </CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-slate-100">
              {profiles.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{p.full_name}</div>
                    <div className="text-slate-500">{p.email || "Patient (OTP)"} {p.departments?.name ? `· ${p.departments.name}` : ""}</div>
                  </div>
                  <Badge variant={p.role === "admin" ? "slate" : p.role === "billing" ? "indigo" : p.role === "staff" ? "teal" : "neutral"}>
                    {p.role}
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}

      {mode === "departments" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-4">
            <CardHeader><CardTitle className="flex items-center gap-2"><Building2 className="h-4 w-4 text-teal-700" />Add Department</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={handleCreateDept} className="space-y-3">
                <div><Label>Department Name</Label><Input value={deptName} onChange={(e) => setDeptName(e.target.value)} required /></div>
                <div><Label>Code</Label><Input value={deptCode} onChange={(e) => setDeptCode(e.target.value)} placeholder="ORTHO" required /></div>
                <Button type="submit" className="w-full" disabled={busy}>Add Department</Button>
              </form>
            </CardContent>
          </Card>
          <Card className="lg:col-span-8">
            <CardHeader><CardTitle>Departments</CardTitle></CardHeader>
            <CardContent className="divide-y divide-slate-100">
              {departments.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No departments yet. Add your first department (for example Diagnostics or Cardiology) on the left to unlock service catalogues and department-scoped staff accounts.
                </div>
              ) : (
                departments.map((d) => (
                  <div key={d.id} className="py-3 flex justify-between text-sm">
                    <span className="font-medium text-slate-900">{d.name}</span>
                    <Badge variant="neutral">{d.code}</Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {(mode === "overview" || mode === "services") && (
        <div className="space-y-5">
          {mode === "services" && (
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><ListChecks className="h-4 w-4 text-teal-700" />Add Catalogue Service</CardTitle></CardHeader>
              <CardContent>
                <form onSubmit={handleCreateService} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div><Label>Service Name</Label><Input value={svcName} onChange={(e) => setSvcName(e.target.value)} required /></div>
                  <div><Label>Code</Label><Input value={svcCode} onChange={(e) => setSvcCode(e.target.value)} placeholder="DIAG-CT" required /></div>
                  <div><Label>Category</Label><Input value={svcCategory} onChange={(e) => setSvcCategory(e.target.value)} required /></div>
                  <div>
                    <Label>Department</Label>
                    <Select value={svcDept} onChange={(e) => setSvcDept(e.target.value)} required disabled={departments.length === 0}>
                      {departments.length === 0 ? (
                        <option value="">Create a department first</option>
                      ) : (
                        departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)
                      )}
                    </Select>
                  </div>
                  <div><Label>Price (₹)</Label><Input value={svcPrice} onChange={(e) => setSvcPrice(e.target.value)} placeholder="2500" required /></div>
                  <div className="flex items-end gap-2">
                    <label className="flex items-center gap-2 text-xs text-slate-700 h-10">
                      <input type="checkbox" checked={svcApproval} onChange={(e) => setSvcApproval(e.target.checked)} />
                      Approval req.
                    </label>
                    <Button type="submit" disabled={busy || departments.length === 0}>Add</Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Hospital Price Catalogue (Integer Paise Snapshots)</CardTitle>
              <p className="text-[11px] text-slate-500">
                Updating a price appends to service_price_history and never mutates already posted charges.
              </p>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3">Service</th>
                    <th className="py-2 pr-3">Dept</th>
                    <th className="py-2 pr-3">Current Price</th>
                    <th className="py-2 pr-3">Approval</th>
                    <th className="py-2 text-right">Revise Price (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {services.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        No catalogue services yet. Create a department first, then add services and prices so staff can post charges.
                      </td>
                    </tr>
                  ) : (
                    services.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 pr-3 font-medium text-slate-900">
                        {s.service_name} <span className="text-slate-400">({s.code})</span>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">{s.departments?.name}</td>
                      <td className="py-2.5 pr-3 font-bold tabular-nums">{formatINR(s.current_price_paise)}</td>
                      <td className="py-2.5 pr-3">
                        {s.requires_approval ? <Badge variant="amber">Required</Badge> : <Badge variant="neutral">Standard</Badge>}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Input
                            className="h-7 w-24 text-xs"
                            placeholder="New ₹"
                            value={priceDraft[s.id] || ""}
                            onChange={(e) => setPriceDraft((prev) => ({ ...prev, [s.id]: e.target.value }))}
                          />
                          <Button size="sm" variant="outline" onClick={() => handleUpdatePrice(s.id)} disabled={busy}>
                            Update
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {(mode === "overview" || mode === "audit") && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-teal-700" />
              Append-Only Audit Log
            </CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
            {auditLogs.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">No audit events recorded yet.</div>
            ) : (
              auditLogs.map((a) => (
                <div key={a.id} className="py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div>
                    <Badge variant="neutral" className="mr-2">{a.action}</Badge>
                    <span className="text-slate-700">{a.reason || a.entity_type}</span>
                  </div>
                  <span className="text-slate-400 shrink-0">{formatDateTime(a.created_at)}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {mode === "settings" && (
        <Card>
          <CardHeader><CardTitle>Hospital Billing Thresholds & Policies</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700">
            <div><strong>Hospital:</strong> {hospitalName}</div>
            <div><strong>Costly procedure approval threshold:</strong> {formatINR(thresholdPaise)}</div>
            <p className="text-xs text-slate-500 pt-2">
              Charges at or above this threshold (or marked &ldquo;requires approval&rdquo; in the catalogue) cannot be posted without patient acknowledgement or a logged emergency override.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
