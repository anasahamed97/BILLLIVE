# BillLive — No surprise at discharge.

**Real-Time Hospital Billing Transparency & Patient Dispute Resolution Platform**

BillLive gives hospitalized patients and their authorized family members real-time, itemized visibility into hospital expenses. Every financial event is insert-only, denominated in integer **paise**, protected by PostgreSQL **Row Level Security (RLS)**, and synced live via **Supabase Realtime**.

---

## Core Integrity Guarantees (Enforced in PostgreSQL + Server)

1. **Insert-Only Financial Ledger:** `UPDATE` and `DELETE` on `billing_events`, `audit_events`, and `service_price_history` are blocked by `REVOKE UPDATE, DELETE` and `BEFORE UPDATE OR DELETE` triggers for all app roles.
2. **Single-Reversal-Only Corrections:** Corrections create a linked `REVERSAL` or `ADJUSTMENT` row with a mandatory `reason` (≥ 5 chars) referencing `original_event_id`. Partial unique index `idx_billing_events_single_reversal` guarantees a charge can be reversed **only once**, and `post_reversal` negates remaining net (`charge + adjustments`).
3. **Integer Paise Everywhere:** All monetary columns use PostgreSQL `bigint` (`*_paise`). Prices are fetched from `services` on the server inside `post_charge()` and snapshotted onto each event.
4. **Idempotent Double-Click Protection:** `billing_events.idempotency_key` is `UNIQUE`, and all money RPCs verify caller auth/role/hospital, operation, and payload before returning an existing row.
5. **Strict Role & Isolation Model (No Public Sign-Up):**
   - `admin`: creates staff/billing accounts, manages departments & price list, views audit logs.
   - `staff`: logs in with email/password and can post charges **only for their assigned department**.
   - `billing`: separate `/billing/dashboard` desk to review bills, record deposits/refunds, post reversals/adjustments with reason, and resolve queries.
   - `patient`: registered at admission with a real, unique email address, logs in via a **6-digit Email OTP** (`signInWithOtp` + `verifyOtp`), and can read **only their own admission/bill**.
   - Users **cannot change their own role**, `email`, `phone_e164`, `hospital_id`, `department_id`, or `active` status (`trg_profiles_no_self_escalation`).
6. **Costly Procedure Approval Gating:** Procedures flagged `requires_approval` or priced `>= hospitals.approval_threshold_paise` cannot be billed in `post_charge()` unless linked to a single-use, unexpired, patient-`acknowledged` estimate OR a logged `emergency_overrides` record.
7. **Secure Expiring QR Tokens:** QR codes hold only a cryptographically random URL token (`/verify?t=<rawToken>`). Only its HMAC-SHA256 hash (`BILLLIVE_TOKEN_SECRET`) is stored in `qr_access_tokens` with expiry and revocation. After Email OTP verification, the server verifies the signed-in patient owns the admission in the QR token.
8. **Real-Time Sync + Reconnect Re-fetch:** `useRealtimeSync` subscribes to `billing_events`, `billing_queries`, `billing_query_messages`, `procedure_estimates`, and `procedure_acknowledgements` and re-fetches authoritative DB rows on reconnect or tab focus.

---

## Project Structure

```text
supabase/
  migrations/
    0001_schema.sql              # Tables, integer paise, immutability & validation triggers
    0002_rls.sql                 # Strict RLS for hospital, department & patient isolation
    0003_functions.sql           # Atomic RPCs (post_charge, post_reversal, post_adjustment, ...)
    0005_security_fixes.sql      # Hardening: takeover, approval, reversal, idempotency, RLS, refunds
    0006_service_role_grants.sql # Schema, table, sequence & function grants for service_role
    0007_remove_demo.sql         # Drops simulated OTP objects & sets is_demo defaults to false
  templates/
    magic_link.html              # 6-digit {{ .Token }} email template for Supabase Auth
  tests/
    rls_verification.sql         # Repeatable SQL verification query
scripts/
  create-hospital.mjs            # Interactive first-time hospital & admin setup script
src/
  lib/
    money.ts                     # Integer-paise formatting, parsing & summary math
    validators.ts                # Zod schemas (shared client/server validation)
    security.ts                  # Random QR tokens & HMAC-SHA256 hashing
    rate-limit.ts                # Server-side sliding-window OTP rate limiter
    api-errors.ts                # Sanitizes database errors for browser responses
    auth.ts                      # Server-side session & role guards
    supabase/                    # client.ts, server.ts, admin.ts (server-only), config.ts
    hooks/useRealtimeSync.ts     # Realtime subscription + reconnect re-fetch
  app/
    page.tsx                     # Landing page
    login/page.tsx               # Staff/Billing/Admin email+password & Patient email OTP login
    verify/page.tsx              # QR token + email OTP verification
    patient/*                    # dashboard, bill, queries, approvals, history, profile
    staff/*                      # dashboard, patients, patients/[id], billing, queries, approvals, history
    billing/dashboard/           # Dedicated Billing Desk dashboard
    admin/*                      # dashboard, staff, departments, services, audit, settings
    api/*                        # Validated server routes (auth, billing, queries, estimates, qr, admin)
tests/
  billing.test.ts                # Unit tests for ledger math, rate limiter & config guards
  security_fix_*.test.mjs        # Real-DB security tests (require separate TEST_SUPABASE_* project)
```

---

## Setup Instructions (New Supabase Project)

1. **Install dependencies**
   ```bash
   npm install
   ```
2. **Configure environment variables**
   ```bash
   cp .env.example .env.local
   ```
   Fill in:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `NEXT_PUBLIC_APP_URL` (required in production; no localhost fallback)
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only)
   - `BILLLIVE_TOKEN_SECRET` (required in production; min 16 characters, e.g. `openssl rand -hex 32`)
3. **Apply SQL migrations in exact order** (in Supabase SQL Editor or via Supabase CLI):
   1. `supabase/migrations/0001_schema.sql`
   2. `supabase/migrations/0002_rls.sql`
   3. `supabase/migrations/0003_functions.sql`
   4. `supabase/migrations/0005_security_fixes.sql`
   5. `supabase/migrations/0006_service_role_grants.sql`
   6. `supabase/migrations/0007_remove_demo.sql`
   *(Note: `0004_seed.sql` was removed with demo mode; skip 0004.)*
4. **Configure Supabase Auth (Custom SMTP + URLs + Email Template):**
   - **Authentication → Providers → Email:** Enable Email provider.
   - **Authentication → Sign In / Providers → SMTP Settings:** Enable **Custom SMTP** and enter your SMTP host, port, username, password, and sender email so patients receive real 6-digit OTP emails reliably.
   - **Authentication → Email Templates → Magic Link:** Paste the HTML from [magic_link.html](file:///c:/Users/anasa/OneDrive/Desktop/codeodisha/supabase/templates/magic_link.html) so the email sends the 6-digit `{{ .Token }}` code.
   - **Authentication → URL Configuration:**
     - **Site URL:** `https://your-production-domain.com` (or `http://localhost:3000` for local dev).
     - **Redirect URLs:** Add `https://your-production-domain.com/**` (and `http://localhost:3000/**` if developing locally).
5. **Create your hospital and first administrator**
   ```bash
   node --env-file=.env.local scripts/create-hospital.mjs
   ```
   The script prompts interactively for hospital name, admin name, admin email, and password (safe to run more than once).
6. **Configure the hospital in the Admin UI**
   - Sign in at `/login` as your new Admin.
   - Create **Departments**, then add **Services & Prices**, then create **Staff** and **Billing** accounts.
   - Billing/Admin users can then register patients at admission with their real email address and initial deposit.

---

## Verification & Deployment (Vercel + Supabase)

- **Unit tests:** `npm test`
- **Database security tests:** Configure a **separate** test Supabase project (`TEST_SUPABASE_URL`, `TEST_SUPABASE_ANON_KEY`, `TEST_SUPABASE_SERVICE_ROLE_KEY` in `.env.local` — the test runner refuses to run against `NEXT_PUBLIC_SUPABASE_URL`) and run:
  ```bash
  node --env-file=.env.local --test tests/security_fix_*.test.mjs
  ```
- **Typecheck & Production Build:**
  ```bash
  npm run typecheck
  npm run build
  ```
- **Deploy to Vercel:** Push to GitHub, import into Vercel, and set all environment variables from `.env.example` (`NEXT_PUBLIC_APP_URL` and `BILLLIVE_TOKEN_SECRET` are mandatory in production; keep `SUPABASE_SERVICE_ROLE_KEY` server-only).
