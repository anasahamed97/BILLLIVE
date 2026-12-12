"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  History,
  MessageSquareWarning,
  Radio,
  Search,
  Undo2,
  ChevronDown,
  ChevronUp,
  Info,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeSync } from "@/lib/hooks/useRealtimeSync";
import {
  computeBillingSummary,
  computeChargeNetPaise,
  evaluateThresholdAlerts,
  formatINR,
  type BillingEventType,
  type ThresholdConfig,
} from "@/lib/money";
import { QUERY_TYPE_LABELS } from "@/lib/validators";
import { formatDateOnly, formatDateTime } from "@/lib/utils";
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

export interface PatientEventRow {
  id: string;
  event_type: BillingEventType;
  reference_id: string;
  original_event_id: string | null;
  service_name: string;
  category: string;
  description: string;
  quantity: number;
  unit_price_paise: number;
  amount_paise: number;
  reason: string | null;
  occurred_at: string;
  created_at: string;
  departments?: { name?: string } | null;
}

export interface PatientQueryRow {
  id: string;
  billing_event_id: string;
  query_type: keyof typeof QUERY_TYPE_LABELS;
  description: string;
  status: string;
  priority: string;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
  messages?: { id: string; sender_id: string; message: string; created_at: string }[];
}

export interface PatientEstimateRow {
  id: string;
  procedure_name: string;
  estimated_amount_paise: number;
  breakdown: { label: string; amount_paise: number }[];
  staff_explanation: string;
  status: string;
  expires_at: string;
  created_at: string;
  departments?: { name?: string } | null;
}

export interface PatientAdmissionInfo {
  id: string;
  session_code: string;
  ward_label: string;
  admission_date: string;
  status: string;
  patient_name: string;
  patient_reference: string;
  hospital_name: string;
  department_name: string;
}

export function PatientLivePortal({
  admission,
  mode = "overview",
  currentUserId,
}: {
  admission: PatientAdmissionInfo;
  mode?: "overview" | "bill" | "queries" | "approvals" | "history" | "profile";
  currentUserId: string;
}) {
  const [events, setEvents] = useState<PatientEventRow[]>([]);
  const [queries, setQueries] = useState<PatientQueryRow[]>([]);
  const [estimates, setEstimates] = useState<PatientEstimateRow[]>([]);
  const [thresholds, setThresholds] = useState<ThresholdConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [liveToast, setLiveToast] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Dispute modal state
  const [disputeTarget, setDisputeTarget] = useState<PatientEventRow | null>(null);
  const [queryType, setQueryType] = useState<keyof typeof QUERY_TYPE_LABELS>("possible_duplicate");
  const [queryDesc, setQueryDesc] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Approval clarification state
  const [clarifyNote, setClarifyNote] = useState<Record<string, string>>({});

  const fetchAll = useCallback(
    async (reason?: string) => {
      const supabase = createClient();
      try {
        const [evRes, qRes, mRes, estRes, thrRes] = await Promise.all([
          supabase
            .from("billing_events")
            .select(
              "id, event_type, reference_id, original_event_id, service_name, category, description, quantity, unit_price_paise, amount_paise, reason, occurred_at, created_at, departments(name)"
            )
            .eq("admission_id", admission.id)
            .order("created_at", { ascending: false }),
          supabase
            .from("billing_queries")
            .select("id, billing_event_id, query_type, description, status, priority, resolution_note, created_at, updated_at")
            .eq("admission_id", admission.id)
            .order("created_at", { ascending: false }),
          supabase
            .from("billing_query_messages")
            .select("id, query_id, sender_id, message, created_at")
            .order("created_at", { ascending: true }),
          supabase
            .from("procedure_estimates")
            .select(
              "id, procedure_name, estimated_amount_paise, breakdown, staff_explanation, status, expires_at, created_at, departments(name)"
            )
            .eq("admission_id", admission.id)
            .order("created_at", { ascending: false }),
          supabase
            .from("financial_thresholds")
            .select(
              "deposit_threshold_percent, deposit_threshold_paise, out_of_pocket_threshold_paise, insurance_estimate_paise"
            )
            .eq("admission_id", admission.id)
            .maybeSingle(),
        ]);

        if (evRes.error) throw evRes.error;
        setEvents((evRes.data || []) as unknown as PatientEventRow[]);

        const msgsByQuery = new Map<string, { id: string; sender_id: string; message: string; created_at: string }[]>();
        for (const m of (mRes.data || []) as { id: string; query_id: string; sender_id: string; message: string; created_at: string }[]) {
          const arr = msgsByQuery.get(m.query_id) || [];
          arr.push(m);
          msgsByQuery.set(m.query_id, arr);
        }

        const mergedQueries = ((qRes.data || []) as PatientQueryRow[]).map((q) => ({
          ...q,
          messages: msgsByQuery.get(q.id) || [],
        }));
        setQueries(mergedQueries);
        setEstimates((estRes.data || []) as unknown as PatientEstimateRow[]);
        setThresholds((thrRes.data as ThresholdConfig | null) || null);
        setError(null);

        if (reason && reason.endsWith("_change")) {
          setLiveToast("Bill updated live from hospital database");
          setTimeout(() => setLiveToast(null), 3500);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load billing records.");
      } finally {
        setLoading(false);
      }
    },
    [admission.id]
  );

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const rtStatus = useRealtimeSync({
    channelName: `patient-admission-${admission.id}`,
    admissionId: admission.id,
    onSync: fetchAll,
  });

  const summary = useMemo(() => computeBillingSummary(events), [events]);
  const alerts = useMemo(
    () => evaluateThresholdAlerts(summary, thresholds),
    [summary, thresholds]
  );

  const categories = useMemo(
    () => Array.from(new Set(events.map((e) => e.category))).sort(),
    [events]
  );

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (categoryFilter !== "all" && ev.category !== categoryFilter) return false;
      if (statusFilter === "reversed") {
        const info = computeChargeNetPaise(ev.id, ev.amount_paise, events);
        if (!info.isReversed && ev.event_type !== "REVERSAL") return false;
      } else if (statusFilter !== "all" && ev.event_type !== statusFilter) {
        return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = `${ev.service_name} ${ev.reference_id} ${ev.description} ${ev.category} ${ev.departments?.name || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, categoryFilter, statusFilter, search]);

  async function submitDispute(e: React.FormEvent) {
    e.preventDefault();
    if (!disputeTarget) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/queries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          admission_id: admission.id,
          billing_event_id: disputeTarget.id,
          query_type: queryType,
          description: queryDesc.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not submit query.");
      setDisputeTarget(null);
      setQueryDesc("");
      await fetchAll();
      setLiveToast("Query submitted to the billing desk");
      setTimeout(() => setLiveToast(null), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit query.");
    } finally {
      setSubmitting(false);
    }
  }

  async function respondEstimate(
    estimateId: string,
    status: "acknowledged" | "clarification_requested" | "declined"
  ) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/estimates/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          estimate_id: estimateId,
          acknowledgement_status: status,
          clarification_message: clarifyNote[estimateId] || "",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not submit response.");
      await fetchAll();
      setLiveToast(`Estimate marked: ${status.replace("_", " ")}`);
      setTimeout(() => setLiveToast(null), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to respond to estimate.");
    } finally {
      setSubmitting(false);
    }
  }

  const openQueriesCount = queries.filter((q) =>
    ["open", "under_review", "responded"].includes(q.status)
  ).length;
  const pendingEstimates = estimates.filter((e) => e.status === "pending");

  return (
    <div className="space-y-6">
      {/* Top Patient Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              {admission.patient_name}
            </h1>
            <Badge variant="teal">{admission.session_code}</Badge>
            <Badge
              variant={
                rtStatus === "live"
                  ? "emerald"
                  : rtStatus === "reconnecting"
                  ? "amber"
                  : "neutral"
              }
            >
              <Radio className="h-3 w-3" />
              {rtStatus === "live" ? "Live" : rtStatus}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {admission.hospital_name} · {admission.department_name} · {admission.ward_label} · Admitted{" "}
            {formatDateOnly(admission.admission_date)}
          </p>
        </div>

        <div className="no-print flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Download className="h-3.5 w-3.5" />
            Print / PDF Statement
          </Button>
        </div>
      </div>

      {/* Live Toast */}
      <AnimatePresence>
        {liveToast && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="rounded-md border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-900 flex items-center gap-2"
          >
            <CheckCircle2 className="h-4 w-4 text-teal-700" />
            {liveToast}
          </motion.div>
        )}
      </AnimatePresence>

      {error && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* Threshold Alerts */}
      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.map((al) => (
            <div
              key={al.id}
              className={`rounded-md border px-4 py-3 text-xs flex items-start gap-2.5 ${
                al.severity === "critical"
                  ? "border-rose-200 bg-rose-50 text-rose-900"
                  : al.severity === "warning"
                  ? "border-amber-200 bg-amber-50 text-amber-900"
                  : "border-indigo-200 bg-indigo-50 text-indigo-900"
              }`}
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">{al.title}:</span> {al.message}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Financial Summary Cards */}
      {(mode === "overview" || mode === "bill") && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <Card>
            <CardContent className="p-4 sm:p-5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Current Net Bill
              </div>
              <motion.div
                key={summary.net_bill_paise}
                initial={{ scale: 1.04, color: "#0f766e" }}
                animate={{ scale: 1, color: "#0f172a" }}
                className="mt-1.5 text-xl sm:text-2xl font-bold tabular-nums"
              >
                {loading ? "…" : formatINR(summary.net_bill_paise)}
              </motion.div>
              <div className="mt-1 text-[11px] text-slate-500">
                {summary.charge_count} charges · {summary.reversed_charge_ids.length} reversed
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 sm:p-5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Deposit Balance
              </div>
              <div className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
                {loading ? "…" : formatINR(summary.deposit_balance_paise)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Remaining: {formatINR(summary.remaining_deposit_paise)}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 sm:p-5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Est. Liability
              </div>
              <div className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
                {loading ? "…" : formatINR(summary.estimated_liability_paise)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Adjustments: {formatINR(summary.total_adjustments_paise + summary.total_reversals_paise, { showSign: true })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 sm:p-5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Open Items
              </div>
              <div className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
                {openQueriesCount + pendingEstimates.length}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {openQueriesCount} queries · {pendingEstimates.length} approvals
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Pending Procedure Approvals Banner (Overview & Approvals) */}
      {(mode === "overview" || mode === "approvals") && estimates.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-teal-700" />
              Procedure Cost Estimates & Acknowledgements
            </CardTitle>
            <p className="text-[11px] text-slate-500">
              Cost acknowledgement confirms financial visibility only — it is not blanket consent to medical treatment.
            </p>
          </CardHeader>
          <CardContent className="space-y-3">
            {estimates.map((est) => (
              <div
                key={est.id}
                className="rounded-md border border-slate-200 p-4 space-y-3 bg-slate-50/50"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-slate-900">
                        {est.procedure_name}
                      </span>
                      <Badge
                        variant={
                          est.status === "acknowledged"
                            ? "emerald"
                            : est.status === "pending"
                            ? "amber"
                            : est.status === "overridden"
                            ? "rose"
                            : "neutral"
                        }
                      >
                        {est.status.replace("_", " ")}
                      </Badge>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {est.departments?.name || "Hospital"} · Valid until {formatDateTime(est.expires_at)}
                    </div>
                  </div>
                  <div className="text-lg font-bold text-slate-900 tabular-nums">
                    {formatINR(est.estimated_amount_paise)}
                  </div>
                </div>

                {est.staff_explanation && (
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {est.staff_explanation}
                  </p>
                )}

                {Array.isArray(est.breakdown) && est.breakdown.length > 0 && (
                  <div className="rounded border border-slate-200 bg-white divide-y divide-slate-100 text-xs">
                    {est.breakdown.map((b, i) => (
                      <div key={i} className="flex justify-between px-3 py-1.5">
                        <span className="text-slate-600">{b.label}</span>
                        <span className="font-medium tabular-nums">
                          {formatINR(b.amount_paise)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {est.status === "pending" && (
                  <div className="space-y-2.5 pt-1">
                    <Input
                      placeholder="Optional note or clarification question…"
                      value={clarifyNote[est.id] || ""}
                      onChange={(e) =>
                        setClarifyNote((prev) => ({ ...prev, [est.id]: e.target.value }))
                      }
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={submitting}
                        onClick={() => respondEstimate(est.id, "acknowledged")}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Acknowledge Cost Estimate
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={submitting}
                        onClick={() => respondEstimate(est.id, "clarification_requested")}
                      >
                        Request Clarification
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={submitting}
                        onClick={() => respondEstimate(est.id, "declined")}
                      >
                        Decline Acknowledgement
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Live Itemized Bill */}
      {(mode === "overview" || mode === "bill" || mode === "history") && (
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <CardTitle className="flex items-center gap-2">
                {mode === "history" ? (
                  <History className="h-4 w-4 text-teal-700" />
                ) : (
                  <Radio className="h-4 w-4 text-teal-700" />
                )}
                {mode === "history"
                  ? "Complete Immutable Billing History"
                  : "Live Itemized Bill"}
              </CardTitle>
              <div className="flex flex-wrap gap-2 no-print">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <Input
                    className="h-8 pl-8 text-xs w-44"
                    placeholder="Search service / ref…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <Select
                  className="h-8 text-xs w-36"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <option value="all">All categories</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
                <Select
                  className="h-8 text-xs w-32"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="all">All events</option>
                  <option value="CHARGE">Charges</option>
                  <option value="REVERSAL">Reversals</option>
                  <option value="ADJUSTMENT">Adjustments</option>
                  <option value="DEPOSIT">Deposits</option>
                  <option value="reversed">Reversed only</option>
                </Select>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="py-10 text-center text-sm text-slate-500">
                Loading immutable ledger…
              </div>
            ) : filteredEvents.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                No billing events match your filter.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredEvents.map((ev) => {
                  const netInfo =
                    ev.event_type === "CHARGE"
                      ? computeChargeNetPaise(ev.id, ev.amount_paise, events)
                      : null;
                  const isExpanded = expandedId === ev.id;
                  const relatedQueries = queries.filter(
                    (q) => q.billing_event_id === ev.id
                  );

                  return (
                    <div key={ev.id} className="py-3.5 first:pt-1">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-sm font-semibold ${
                                netInfo?.isReversed
                                  ? "line-through text-slate-400"
                                  : "text-slate-900"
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
                                  : ev.event_type === "ADJUSTMENT"
                                  ? "indigo"
                                  : "neutral"
                              }
                            >
                              {ev.event_type}
                            </Badge>
                            {netInfo?.isReversed && (
                              <Badge variant="rose">
                                <Undo2 className="h-3 w-3" />
                                Reversed
                              </Badge>
                            )}
                            {relatedQueries.length > 0 && (
                              <Badge variant="amber">
                                {relatedQueries.length} query
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {ev.reference_id} · {ev.departments?.name || "Hospital"} ·{" "}
                            {ev.category} · {formatDateTime(ev.created_at)}
                          </div>
                          {ev.reason && (
                            <div className="text-xs text-rose-700 bg-rose-50 inline-block px-2 py-0.5 rounded mt-0.5">
                              Reason: {ev.reason}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                          <div className="text-right">
                            <div
                              className={`text-sm font-bold tabular-nums ${
                                ev.amount_paise < 0
                                  ? "text-rose-700"
                                  : ev.event_type === "DEPOSIT"
                                  ? "text-emerald-700"
                                  : "text-slate-900"
                              }`}
                            >
                              {formatINR(ev.amount_paise, {
                                showSign: ev.event_type !== "CHARGE",
                              })}
                            </div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              {ev.quantity} × {formatINR(ev.unit_price_paise)}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                            className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer no-print"
                            aria-label="Toggle charge details"
                          >
                            {isExpanded ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-2.5">
                          <div className="text-slate-700">
                            <strong>Description:</strong> {ev.description || "—"}
                          </div>
                          {netInfo && netInfo.linkedEvents.length > 0 && (
                            <div className="text-slate-700">
                              <strong>Net effect after corrections:</strong>{" "}
                              <span className="font-semibold tabular-nums">
                                {formatINR(netInfo.netPaise)}
                              </span>
                            </div>
                          )}
                          <div className="flex items-center gap-2 no-print">
                            {ev.event_type === "CHARGE" && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setDisputeTarget(ev)}
                              >
                                <MessageSquareWarning className="h-3.5 w-3.5" />
                                Question this charge
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Queries Thread */}
      {(mode === "overview" || mode === "queries") && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageSquareWarning className="h-4 w-4 text-teal-700" />
              Your Billing Queries
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {queries.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                No billing queries raised yet. Expand any charge in your bill and click &ldquo;Question this charge&rdquo;.
              </div>
            ) : (
              queries.map((q) => {
                const ev = events.find((e) => e.id === q.billing_event_id);
                return (
                  <div
                    key={q.id}
                    className="rounded-md border border-slate-200 p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900">
                          {QUERY_TYPE_LABELS[q.query_type] || q.query_type}
                        </span>
                        <Badge
                          variant={
                            q.status === "resolved" || q.status === "closed"
                              ? "emerald"
                              : q.status === "responded"
                              ? "teal"
                              : "amber"
                          }
                        >
                          {q.status.replace("_", " ")}
                        </Badge>
                      </div>
                      <span className="text-[11px] text-slate-500">
                        {formatDateTime(q.created_at)}
                      </span>
                    </div>
                    {ev && (
                      <div className="text-xs text-slate-500">
                        Regarding: <strong>{ev.service_name}</strong> ({ev.reference_id}) ·{" "}
                        {formatINR(ev.amount_paise)}
                      </div>
                    )}
                    {q.messages && q.messages.length > 0 && (
                      <div className="space-y-2 pt-1">
                        {q.messages.map((m) => (
                          <div
                            key={m.id}
                            className={`rounded-md px-3 py-2 text-xs ${
                              m.sender_id === currentUserId
                                ? "bg-teal-50 text-teal-950 border border-teal-100"
                                : "bg-slate-100 text-slate-900 border border-slate-200"
                            }`}
                          >
                            <div className="font-semibold text-[10px] uppercase tracking-wider text-slate-500 mb-0.5">
                              {m.sender_id === currentUserId ? "You" : "Hospital Billing Desk"} ·{" "}
                              {formatDateTime(m.created_at)}
                            </div>
                            {m.message}
                          </div>
                        ))}
                      </div>
                    )}
                    {q.resolution_note && (
                      <div className="rounded bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-900">
                        <strong>Resolution:</strong> {q.resolution_note}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {/* Profile view */}
      {mode === "profile" && (
        <Card>
          <CardHeader>
            <CardTitle>Admission & Account Details</CardTitle>
          </CardHeader>
          <CardContent className="grid sm:grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-xs text-slate-500">Patient Name</div>
              <div className="font-medium text-slate-900">{admission.patient_name}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Patient Reference</div>
              <div className="font-medium text-slate-900">{admission.patient_reference}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Admission Session</div>
              <div className="font-medium text-slate-900">{admission.session_code}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Hospital / Ward</div>
              <div className="font-medium text-slate-900">
                {admission.hospital_name} · {admission.ward_label}
              </div>
            </div>
            <div className="sm:col-span-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 flex items-start gap-2">
              <Info className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
              <span>
                Your billing records are protected by PostgreSQL Row Level Security. Only you (this verified admission session) and authorized hospital staff can access them.
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Dispute Modal */}
      {disputeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <div className="w-full max-w-md rounded-lg bg-white border border-slate-200 shadow-xl p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Question this charge
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                {disputeTarget.service_name} · {disputeTarget.reference_id} ·{" "}
                {formatINR(disputeTarget.amount_paise)}
              </p>
            </div>
            <form onSubmit={submitDispute} className="space-y-3">
              <div>
                <Label>Reason</Label>
                <Select
                  value={queryType}
                  onChange={(e) =>
                    setQueryType(e.target.value as keyof typeof QUERY_TYPE_LABELS)
                  }
                >
                  {Object.entries(QUERY_TYPE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>Explanation (optional)</Label>
                <Textarea
                  placeholder="Share any helpful details for the billing desk…"
                  value={queryDesc}
                  onChange={(e) => setQueryDesc(e.target.value)}
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Raising a query notifies the billing desk without deleting or altering the original charge.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDisputeTarget(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Submitting…" : "Submit Query"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
