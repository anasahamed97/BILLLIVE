/**
 * BillLive — Integer-paise monetary helpers & authoritative ledger math.
 * NEVER use floating-point arithmetic for financial totals.
 *
 * Sign convention (matches supabase/migrations/0001_schema.sql):
 *   CHARGE     : amount_paise > 0
 *   REVERSAL   : amount_paise < 0 (exact negation of original CHARGE, single reversal only)
 *   ADJUSTMENT : amount_paise <> 0 (partial correction referencing original CHARGE)
 *   DEPOSIT    : amount_paise > 0
 *   REFUND     : amount_paise < 0
 */

export type UserRole = "admin" | "staff" | "billing" | "patient";

export type BillingEventType =
  | "CHARGE"
  | "REVERSAL"
  | "ADJUSTMENT"
  | "DEPOSIT"
  | "REFUND";

export interface LedgerEventLike {
  id: string;
  event_type: BillingEventType;
  amount_paise: number;
  original_event_id?: string | null;
}

export interface BillingSummary {
  total_posted_charges_paise: number;
  total_reversals_paise: number;
  total_adjustments_paise: number;
  net_bill_paise: number;
  total_deposits_paise: number;
  total_refunds_paise: number;
  deposit_balance_paise: number;
  remaining_deposit_paise: number;
  estimated_liability_paise: number;
  charge_count: number;
  reversed_charge_ids: string[];
}

export function assertIntegerPaise(value: number, label = "amount_paise"): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer representing paise (got ${value}).`);
  }
}

/**
 * Format integer paise into Indian Rupee display string (e.g., 150000 -> "₹1,500.00").
 * Uses pure integer division & modulo so floats never corrupt rounding.
 */
export function formatINR(paise: number, options?: { showSign?: boolean; hideZeroPaise?: boolean }): string {
  assertIntegerPaise(paise, "paise");
  const isNegative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const remPaise = abs % 100;

  const formattedRupees = new Intl.NumberFormat("en-IN").format(rupees);
  const showDecimals = !(options?.hideZeroPaise && remPaise === 0);
  const decimals = showDecimals ? `.${String(remPaise).padStart(2, "0")}` : "";
  const sign = isNegative ? "-" : options?.showSign && paise > 0 ? "+" : "";
  return `${sign}₹${formattedRupees}${decimals}`;
}

/**
 * Parse a user-entered rupee string (e.g. "1500.50" or "250") into exact integer paise.
 * Avoids parseFloat("19.99") * 100 floating-point bugs!
 */
export function rupeesToPaise(input: string): number {
  const cleaned = input.trim().replace(/[₹,\s]/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error("Enter a valid amount with up to 2 decimal places.");
  }
  const negative = cleaned.startsWith("-");
  const unsigned = negative ? cleaned.slice(1) : cleaned;
  const [rupeePart, paisePart = ""] = unsigned.split(".");
  const rupees = Number(rupeePart);
  const paise = Number(paisePart.padEnd(2, "0"));
  const total = rupees * 100 + paise;
  if (!Number.isSafeInteger(total)) {
    throw new Error("Amount exceeds safe integer range.");
  }
  return negative ? -total : total;
}

/**
 * Compute authoritative summary directly from immutable ledger rows.
 */
export function computeBillingSummary(events: LedgerEventLike[]): BillingSummary {
  let charges = 0;
  let reversals = 0;
  let adjustments = 0;
  let deposits = 0;
  let refunds = 0;
  let chargeCount = 0;
  const reversedIds: string[] = [];

  for (const ev of events) {
    assertIntegerPaise(ev.amount_paise, `event(${ev.id}).amount_paise`);
    switch (ev.event_type) {
      case "CHARGE":
        charges += ev.amount_paise;
        chargeCount += 1;
        break;
      case "REVERSAL":
        reversals += ev.amount_paise;
        if (ev.original_event_id) {
          reversedIds.push(ev.original_event_id);
        }
        break;
      case "ADJUSTMENT":
        adjustments += ev.amount_paise;
        break;
      case "DEPOSIT":
        deposits += ev.amount_paise;
        break;
      case "REFUND":
        refunds += ev.amount_paise;
        break;
    }
  }

  const netBill = charges + reversals + adjustments;
  const depositBalance = deposits + refunds;

  return {
    total_posted_charges_paise: charges,
    total_reversals_paise: reversals,
    total_adjustments_paise: adjustments,
    net_bill_paise: netBill,
    total_deposits_paise: deposits,
    total_refunds_paise: refunds,
    deposit_balance_paise: depositBalance,
    remaining_deposit_paise: Math.max(depositBalance - netBill, 0),
    estimated_liability_paise: Math.max(netBill - depositBalance, 0),
    charge_count: chargeCount,
    reversed_charge_ids: reversedIds,
  };
}

/**
 * Check deposit consumption & out-of-pocket threshold alerts.
 */
export interface ThresholdConfig {
  deposit_threshold_percent: number;
  deposit_threshold_paise: number;
  out_of_pocket_threshold_paise: number;
  insurance_estimate_paise: number;
}

export interface ThresholdAlert {
  id: string;
  severity: "warning" | "critical" | "info";
  title: string;
  message: string;
}

export function evaluateThresholdAlerts(
  summary: BillingSummary,
  thresholds: ThresholdConfig | null | undefined
): ThresholdAlert[] {
  if (!thresholds) return [];
  const alerts: ThresholdAlert[] = [];

  if (summary.deposit_balance_paise > 0) {
    const consumedPercent = Math.floor(
      (summary.net_bill_paise * 100) / summary.deposit_balance_paise
    );
    if (consumedPercent >= 100) {
      alerts.push({
        id: "deposit-exhausted",
        severity: "critical",
        title: "Deposit exhausted",
        message: `Net bill (${formatINR(summary.net_bill_paise)}) has exceeded the deposit balance (${formatINR(summary.deposit_balance_paise)}).`,
      });
    } else if (consumedPercent >= thresholds.deposit_threshold_percent) {
      alerts.push({
        id: "deposit-threshold",
        severity: "warning",
        title: `Deposit ${consumedPercent}% utilized`,
        message: `Current usage has crossed your configured ${thresholds.deposit_threshold_percent}% alert threshold.`,
      });
    }
  }

  if (
    thresholds.deposit_threshold_paise > 0 &&
    summary.net_bill_paise >= thresholds.deposit_threshold_paise
  ) {
    alerts.push({
      id: "amount-threshold",
      severity: "warning",
      title: "Bill threshold crossed",
      message: `Net bill has reached or passed ${formatINR(thresholds.deposit_threshold_paise)}.`,
    });
  }

  if (
    thresholds.out_of_pocket_threshold_paise > 0 &&
    summary.estimated_liability_paise >= thresholds.out_of_pocket_threshold_paise
  ) {
    alerts.push({
      id: "oop-threshold",
      severity: "critical",
      title: "Out-of-pocket threshold exceeded",
      message: `Estimated remaining liability (${formatINR(summary.estimated_liability_paise)}) exceeds ${formatINR(thresholds.out_of_pocket_threshold_paise)}.`,
    });
  }

  if (thresholds.insurance_estimate_paise > 0) {
    const pct = Math.floor(
      (summary.net_bill_paise * 100) / thresholds.insurance_estimate_paise
    );
    if (pct >= 80) {
      alerts.push({
        id: "insurance-estimate",
        severity: pct >= 100 ? "critical" : "info",
        title: `Configured insurance estimate: ${pct}%`,
        message: `Compared against configured estimate (${formatINR(thresholds.insurance_estimate_paise)}). Not verified with an insurer.`,
      });
    }
  }

  return alerts;
}

/**
 * Pure policy helper: decide if a procedure requires prior patient acknowledgement
 * or logged emergency override before billing.
 */
export function requiresProcedureApproval(params: {
  serviceRequiresApproval: boolean;
  amountPaise: number;
  hospitalThresholdPaise: number;
}): boolean {
  assertIntegerPaise(params.amountPaise, "amountPaise");
  assertIntegerPaise(params.hospitalThresholdPaise, "hospitalThresholdPaise");
  return (
    params.serviceRequiresApproval ||
    params.amountPaise >= params.hospitalThresholdPaise
  );
}

/**
 * Compute net amount for a single charge row including linked reversals & adjustments.
 */
export function computeChargeNetPaise(
  chargeId: string,
  originalAmountPaise: number,
  allEvents: LedgerEventLike[]
): { netPaise: number; isReversed: boolean; linkedEvents: LedgerEventLike[] } {
  const linked = allEvents.filter((e) => e.original_event_id === chargeId);
  const delta = linked.reduce((sum, e) => sum + e.amount_paise, 0);
  const isReversed = linked.some((e) => e.event_type === "REVERSAL");
  return {
    netPaise: originalAmountPaise + delta,
    isReversed,
    linkedEvents: linked,
  };
}
