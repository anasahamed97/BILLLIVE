import test from "node:test";
import assert from "node:assert/strict";
import {
  formatINR,
  rupeesToPaise,
  computeBillingSummary,
  computeChargeNetPaise,
  evaluateThresholdAlerts,
  requiresProcedureApproval,
  type LedgerEventLike,
} from "../src/lib/money.ts";
import {
  generateQrToken,
  hashToken,
  generateSimulatedOtp,
  verifyOtpHash,
} from "../src/lib/security.ts";

test("integer paise parsing avoids floating-point corruption", () => {
  assert.equal(rupeesToPaise("19.99"), 1999);
  assert.equal(rupeesToPaise("1500"), 150000);
  assert.equal(rupeesToPaise("20,000.50"), 2000050);
  assert.equal(rupeesToPaise("-500"), -50000);
  assert.equal(rupeesToPaise("₹1,234.05"), 123405);
  assert.throws(() => rupeesToPaise("12.345"));
  assert.throws(() => rupeesToPaise("abc"));
});

test("formatINR formats exact integer paise in Indian numbering", () => {
  assert.equal(formatINR(2000000), "₹20,000.00");
  assert.equal(formatINR(150000), "₹1,500.00");
  assert.equal(formatINR(-50000), "-₹500.00");
  assert.equal(formatINR(50000, { showSign: true }), "+₹500.00");
  assert.equal(formatINR(2000000, { hideZeroPaise: true }), "₹20,000");
  assert.throws(() => formatINR(12.5));
});

test("computeBillingSummary handles charges, reversals, adjustments, deposits, and refunds", () => {
  const events: LedgerEventLike[] = [
    { id: "dep-1", event_type: "DEPOSIT", amount_paise: 2000000 }, // ₹20,000
    { id: "chg-1", event_type: "CHARGE", amount_paise: 200000 },   // ₹2,000
    { id: "adj-1", event_type: "ADJUSTMENT", amount_paise: -50000, original_event_id: "chg-1" }, // -₹500
    { id: "chg-2", event_type: "CHARGE", amount_paise: 150000 },   // ₹1,500
    { id: "chg-3", event_type: "CHARGE", amount_paise: 150000 },   // ₹1,500 duplicate
    { id: "rev-3", event_type: "REVERSAL", amount_paise: -150000, original_event_id: "chg-3" }, // -₹1,500
  ];

  const sum = computeBillingSummary(events);
  assert.equal(sum.total_posted_charges_paise, 500000);
  assert.equal(sum.total_adjustments_paise, -50000);
  assert.equal(sum.total_reversals_paise, -150000);
  assert.equal(sum.net_bill_paise, 300000); // ₹1,500 + ₹1,500 = ₹3,000
  assert.equal(sum.deposit_balance_paise, 2000000);
  assert.equal(sum.remaining_deposit_paise, 1700000);
  assert.equal(sum.estimated_liability_paise, 0);
  assert.deepEqual(sum.reversed_charge_ids, ["chg-3"]);

  const chg1 = computeChargeNetPaise("chg-1", 200000, events);
  assert.equal(chg1.netPaise, 150000);
  assert.equal(chg1.isReversed, false);

  const chg3 = computeChargeNetPaise("chg-3", 150000, events);
  assert.equal(chg3.netPaise, 0);
  assert.equal(chg3.isReversed, true);
});

test("evaluateThresholdAlerts flags deposit consumption & OOP limits", () => {
  const sum = computeBillingSummary([
    { id: "dep-1", event_type: "DEPOSIT", amount_paise: 2000000 },
    { id: "chg-1", event_type: "CHARGE", amount_paise: 1600000 }, // 80% used
  ]);
  const alerts = evaluateThresholdAlerts(sum, {
    deposit_threshold_percent: 75,
    deposit_threshold_paise: 1500000,
    out_of_pocket_threshold_paise: 2500000,
    insurance_estimate_paise: 0,
  });
  assert.ok(alerts.some((a) => a.id === "deposit-threshold"));
  assert.ok(alerts.some((a) => a.id === "amount-threshold"));
});

test("requiresProcedureApproval enforces costly procedure threshold", () => {
  assert.equal(
    requiresProcedureApproval({
      serviceRequiresApproval: false,
      amountPaise: 150000,
      hospitalThresholdPaise: 500000,
    }),
    false
  );
  assert.equal(
    requiresProcedureApproval({
      serviceRequiresApproval: false,
      amountPaise: 500000,
      hospitalThresholdPaise: 500000,
    }),
    true
  );
  assert.equal(
    requiresProcedureApproval({
      serviceRequiresApproval: true,
      amountPaise: 100000,
      hospitalThresholdPaise: 500000,
    }),
    true
  );
});

test("QR access tokens are high-entropy and stored hashed only", () => {
  const { rawToken, tokenHash } = generateQrToken();
  assert.ok(rawToken.length >= 32);
  assert.notEqual(rawToken, tokenHash);
  assert.equal(hashToken(rawToken), tokenHash);
  assert.notEqual(hashToken("tampered-token"), tokenHash);
});

test("simulated OTP uses 6 digits and timing-safe hash verification", () => {
  const { code, hash } = generateSimulatedOtp();
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyOtpHash(code, hash), true);
  assert.equal(verifyOtpHash("000000" === code ? "111111" : "000000", hash), false);
});
