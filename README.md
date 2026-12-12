# BillLive — No surprise at discharge.

**Real-Time Hospital Billing Transparency & Patient Dispute Resolution Platform**

BillLive gives hospitalized patients and their authorized family members real-time, itemized visibility into hospital expenses. Every financial event is insert-only, denominated in integer **paise**, protected by PostgreSQL **Row Level Security (RLS)**, and synced live via **Supabase Realtime**.

> **Honest Demo Disclaimer:** All seeded patients, hospitals, billing amounts, insurance estimates, and OTP verification codes are **synthetic / simulated**. The core application contains **zero AI features** and makes no real medical or insurance decisions.

---

## Core Integrity Guarantees (Enforced in PostgreSQL + Server)

1. **Insert-Only Financial Ledger:** `UPDATE` and `DELETE` on `billing_events`, `audit_events`, and `service_price_history` are blocked by **both** `REVOKE UPDATE, DELETE` and `BEFORE UPDATE OR DELETE` triggers for all app roles.
2. **Single-Reversal-Only Corrections:** Corrections create a linked `REVERSAL` or `ADJUSTMENT` row with a mandatory `reason` (≥ 5 chars) referencing `original_event_id`. Partial unique index `idx_billing_events_single_reversal` guarantees a charge can be reversed **only once**.
3. **Integer Paise Everywhere:** All monetary columns use PostgreSQL `bigint` (`*_paise`). Prices are always fetched from the `services` catalogue on the server inside the atomic `post_charge()` RPC and snapshotted onto each event.
4. **Idempotent Double-Click Protection:** `billing_events.idempotency_key` is `UNIQUE`. Retrying or double-clicking returns the existing event instead of double-billing.
5. **Strict Role & Isolation Model (No Public Sign-Up):**
   - `admin`: creates staff/billing accounts, manages departments & price list, views audit logs.
   - `staff`: logs in with email/password and can post charges **only for their assigned department**.
   - `billing`: separate `/billing/dashboard` desk to review bills, record deposits, post reversals/adjustments with reason, and resolve queries.
   - `patient`: registered at admission with a mobile number, logs in via **Simulated OTP (DEMO)** into a real Supabase Auth session, and can read **only their own admission/bill**.
   - Users **cannot change their own role**, `hospital_id`, or `department_id` (enforced by trigger `trg_profiles_no_self_escalation`).
6. **Costly Procedure Approval Gating:** Procedures flagged `requires_approval` or priced `>= hospitals.approval_threshold_paise` cannot be billed in `post_charge()` unless linked to a patient `acknowledged` estimate OR a logged `emergency_overrides` record (who, when, mandatory reason).
7. **Secure Expiring QR Tokens:** QR codes hold only a cryptographically random URL token (`/verify?t=<rawToken>`). Only its HMAC-SHA256 hash is stored in `qr_access_tokens` with expiry and revocation. Zero patient or bill data appears in the QR code.
8. **Real-Time Sync + Reconnect Re-fetch:** `useRealtimeSync` subscribes to `billing_events`, `billing_queries`, `billing_query_messages`, `procedure_estimates`, and `procedure_acknowledgements` and automatically re-fetches authoritative DB rows on reconnect or tab focus.

---

## Project Structure

```text
supabase/
  migrations/
    0001_schema.sql          # Tables, integer paise, immutability & validation triggers
    0002_rls.sql             # Strict RLS for hospital, department & patient isolation
    0003_functions.sql       # Atomic RPCs (post_charge, post_reversal, post_adjustment, ...)
    0004_seed.sql            # Synthetic hospital, departments & catalogue services
    0005_security_fixes.sql  # Hardening: takeover, approval, reversal, idempotency, RLS, OTP, refunds
    0006_service_role_grants.sql # Schema, table, sequence & function grants for service_role
  tests/
    rls_verification.sql     # Repeatable SQL verification script
scripts/
  seed-demo.mjs              # Idempotently seeds real auth users, patients & sample ledger
src/
  lib/
    money.ts                 # Integer-paise formatting, parsing & summary math
    validators.ts            # Zod schemas (shared client/server validation)
    security.ts              # Random QR tokens, HMAC hashing, simulated OTP
    auth.ts                  # Server-side session & role guards
    supabase/                # client.ts, server.ts, admin.ts (server-only!)
    hooks/useRealtimeSync.ts # Realtime subscription + reconnect re-fetch
  app/
    page.tsx                 # Landing page
    login/page.tsx           # Staff/Billing/Admin email + Patient simulated OTP login
    verify/page.tsx          # QR token + simulated OTP verification
    demo/page.tsx            # Side-by-side live demo view
    patient/*                # dashboard, bill, queries, approvals, history, profile
    staff/*                  # dashboard, patients, patients/[id], billing, queries, approvals, history
    billing/dashboard/       # Dedicated Billing Desk dashboard
    admin/*                  # dashboard, staff, departments, services, audit, settings
    api/*                    # Validated server routes (auth, billing, queries, estimates, qr, admin)
tests/
  billing.test.ts            # Automated unit tests for ledger math & security helpers
```

---

## Setup Instructions

1. **Install dependencies**
   ```bash
   npm install
   ```
2. **Configure Supabase environment variables**
   ```bash
   cp .env.example .env.local
   ```
   Fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and server-only `SUPABASE_SERVICE_ROLE_KEY`.
3. **Apply SQL migrations** (in Supabase SQL Editor or via Supabase CLI) in order:
   - `supabase/migrations/0001_schema.sql`
   - `supabase/migrations/0002_rls.sql`
   - `supabase/migrations/0003_functions.sql`
   - `supabase/migrations/0004_seed.sql`
   - `supabase/migrations/0005_security_fixes.sql`
   - `supabase/migrations/0006_service_role_grants.sql`
4. **Seed synthetic DEMO accounts & ledger**
   ```bash
   node --env-file=.env.local scripts/seed-demo.mjs
   ```
5. **Run verification & dev server**
   ```bash
   npm test
   npm run build
   npm run dev
   ```
6. **Verify RLS & immutability directly in PostgreSQL**
   Run `supabase/tests/rls_verification.sql` in the Supabase SQL Editor.

---

## Demo Accounts (Synthetic Data Only)

| Role | Credential | Notes |
| --- | --- | --- |
| Admin | `admin@demo.billlive.in` / `BillLive#Admin2026` | Full hospital configuration & staff creation |
| Billing Desk | `billing@demo.billlive.in` / `BillLive#Bill2026` | Reversals, deposits, dispute inbox |
| Diagnostics Staff | `staff.diag@demo.billlive.in` / `BillLive#Staff2026` | Can add **Diagnostics** charges only |
| Cardiology Staff | `staff.card@demo.billlive.in` / `BillLive#Staff2026` | Can add **Cardiology** charges only |
| Patient A (Aarav Kulkarni) | `+919820011001` (Simulated OTP) | ₹20,000 deposit, pending Angiography estimate |
| Patient B (Priya Deshmukh) | `+919820011002` (Simulated OTP) | Strict RLS isolation test target |

---

## Deployment (Vercel + Supabase)

1. Push repository to GitHub and import into **Vercel**.
2. Add the environment variables from `.env.example` in Vercel Project Settings (keep `SUPABASE_SERVICE_ROLE_KEY` server-only). **In production, `BILLLIVE_TOKEN_SECRET` (min 16 chars) is required** — token/OTP hashing will throw if it is missing.
3. Set `NEXT_PUBLIC_APP_URL` to your deployed Vercel URL so generated QR tokens point to `/verify?t=...`.
4. For production use, replace the clearly labelled simulated OTP flow with a real SMS OTP provider (e.g. Supabase Phone Auth + Twilio) and rotate `BILLLIVE_TOKEN_SECRET`.

---

## Known Limitations

- Simulated OTP is strictly for demonstration and returns the code in the API response only when `NEXT_PUBLIC_DEMO_MODE=true`.
- Insurance limits are **configured estimates only** — no real insurer API integration is connected.
- Print/PDF statements use browser print styling (`window.print()`); server-generated signed PDFs are not included.
- Live database RLS and 2-second Realtime latency tests require running against a configured Supabase project (`supabase/tests/rls_verification.sql`).
