-- =============================================================================
-- BillLive — 0001_schema.sql
-- Core schema, integer-paise financial model, immutability & integrity constraints
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- ENUMS
-- -----------------------------------------------------------------------------
do $$ begin
  create type public.user_role as enum ('admin', 'staff', 'billing', 'patient');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.admission_status as enum ('active', 'discharging', 'discharged');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.billing_event_type as enum ('CHARGE', 'REVERSAL', 'ADJUSTMENT', 'DEPOSIT', 'REFUND');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.query_type as enum (
    'unrecognized_service',
    'incorrect_quantity',
    'incorrect_amount',
    'possible_duplicate',
    'need_explanation',
    'other'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.query_status as enum ('open', 'under_review', 'responded', 'resolved', 'closed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.estimate_status as enum ('pending', 'acknowledged', 'clarification_requested', 'declined', 'overridden', 'expired');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.acknowledgement_status as enum ('acknowledged', 'clarification_requested', 'declined');
exception when duplicate_object then null; end $$;

-- -----------------------------------------------------------------------------
-- TABLES
-- -----------------------------------------------------------------------------

create table if not exists public.hospitals (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null default '',
  is_demo boolean not null default true,
  approval_threshold_paise bigint not null default 500000 check (approval_threshold_paise >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  name text not null,
  code text not null default '',
  created_at timestamptz not null default now(),
  unique (hospital_id, name)
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  department_id uuid references public.departments(id) on delete set null,
  full_name text not null,
  email text,
  phone_e164 text,
  role public.user_role not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_staff_requires_dept check (
    role <> 'staff' or department_id is not null
  )
);

create table if not exists public.patients (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  profile_id uuid unique references public.profiles(id) on delete set null,
  display_name text not null,
  patient_reference text not null,
  phone_e164 text not null,
  is_demo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (hospital_id, patient_reference)
);

create table if not exists public.admissions (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete restrict,
  department_id uuid not null references public.departments(id) on delete restrict,
  session_code text not null,
  ward_label text not null default 'General Ward',
  admission_date timestamptz not null default now(),
  discharge_date timestamptz,
  status public.admission_status not null default 'active',
  created_at timestamptz not null default now(),
  unique (hospital_id, session_code)
);

create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  department_id uuid not null references public.departments(id) on delete restrict,
  code text not null,
  service_name text not null,
  description text not null default '',
  category text not null,
  current_price_paise bigint not null check (current_price_paise >= 0),
  requires_approval boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (hospital_id, code)
);

create table if not exists public.service_price_history (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  service_id uuid not null references public.services(id) on delete restrict,
  price_paise bigint not null check (price_paise >= 0),
  changed_by uuid references public.profiles(id) on delete set null,
  reason text not null default 'Catalogue price update',
  effective_from timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.procedure_estimates (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  admission_id uuid not null references public.admissions(id) on delete restrict,
  department_id uuid not null references public.departments(id) on delete restrict,
  service_id uuid references public.services(id) on delete set null,
  procedure_name text not null,
  estimated_amount_paise bigint not null check (estimated_amount_paise > 0),
  breakdown jsonb not null default '[]'::jsonb,
  staff_explanation text not null default '',
  status public.estimate_status not null default 'pending',
  created_by uuid not null references public.profiles(id) on delete restrict,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.procedure_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  estimate_id uuid not null references public.procedure_estimates(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete restrict,
  acknowledgement_status public.acknowledgement_status not null,
  clarification_message text,
  acknowledged_at timestamptz not null default now()
);

create table if not exists public.emergency_overrides (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  estimate_id uuid not null references public.procedure_estimates(id) on delete restrict,
  staff_id uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (length(trim(reason)) >= 10),
  created_at timestamptz not null default now(),
  unique (estimate_id)
);

-- -----------------------------------------------------------------------------
-- IMMUTABLE FINANCIAL LEDGER: billing_events
-- All amounts are integer PAISE (bigint). NEVER floating-point.
-- Sign convention:
--   CHARGE     : amount_paise > 0
--   REVERSAL   : amount_paise < 0, links to original_event_id (CHARGE), single reversal only
--   ADJUSTMENT : amount_paise <> 0, links to original_event_id (CHARGE), mandatory reason
--   DEPOSIT    : amount_paise > 0
--   REFUND     : amount_paise < 0, mandatory reason
-- -----------------------------------------------------------------------------
create table if not exists public.billing_events (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  admission_id uuid not null references public.admissions(id) on delete restrict,
  department_id uuid references public.departments(id) on delete restrict,
  service_id uuid references public.services(id) on delete restrict,
  original_event_id uuid references public.billing_events(id) on delete restrict,
  estimate_id uuid references public.procedure_estimates(id) on delete restrict,
  event_type public.billing_event_type not null,
  reference_id text not null unique,
  idempotency_key text not null unique,
  service_name text not null,
  category text not null default 'General',
  description text not null default '',
  quantity integer not null default 1 check (quantity > 0),
  unit_price_paise bigint not null check (unit_price_paise >= 0),
  amount_paise bigint not null check (amount_paise <> 0),
  reason text,
  created_by uuid not null references public.profiles(id) on delete restrict,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint billing_events_charge_positive check (
    event_type <> 'CHARGE' or amount_paise > 0
  ),
  constraint billing_events_deposit_positive check (
    event_type <> 'DEPOSIT' or amount_paise > 0
  ),
  constraint billing_events_reversal_negative check (
    event_type <> 'REVERSAL' or (amount_paise < 0 and original_event_id is not null and reason is not null and length(trim(reason)) >= 5)
  ),
  constraint billing_events_adjustment_valid check (
    event_type <> 'ADJUSTMENT' or (original_event_id is not null and reason is not null and length(trim(reason)) >= 5)
  ),
  constraint billing_events_refund_negative check (
    event_type <> 'REFUND' or (amount_paise < 0 and reason is not null and length(trim(reason)) >= 5)
  )
);

-- HARD REQUIREMENT: One charge can be reversed ONLY ONCE.
create unique index if not exists idx_billing_events_single_reversal
  on public.billing_events (original_event_id)
  where event_type = 'REVERSAL';

create index if not exists idx_billing_events_admission_created
  on public.billing_events (admission_id, created_at desc);

create index if not exists idx_billing_events_hospital_created
  on public.billing_events (hospital_id, created_at desc);

create index if not exists idx_billing_events_original_event
  on public.billing_events (original_event_id)
  where original_event_id is not null;

-- -----------------------------------------------------------------------------
-- DISPUTES / BILLING QUERIES
-- -----------------------------------------------------------------------------
create table if not exists public.billing_queries (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  admission_id uuid not null references public.admissions(id) on delete restrict,
  billing_event_id uuid not null references public.billing_events(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete restrict,
  query_type public.query_type not null,
  description text not null default '',
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  status public.query_status not null default 'open',
  resolution_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.billing_query_messages (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  query_id uuid not null references public.billing_queries(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete restrict,
  message text not null check (length(trim(message)) > 0),
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- FINANCIAL THRESHOLDS (all in integer paise)
-- Insurance amount is explicitly a CONFIGURED ESTIMATE, not a live insurer feed.
-- -----------------------------------------------------------------------------
create table if not exists public.financial_thresholds (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  admission_id uuid not null unique references public.admissions(id) on delete cascade,
  deposit_threshold_percent integer not null default 75 check (deposit_threshold_percent between 1 and 100),
  deposit_threshold_paise bigint not null default 1500000 check (deposit_threshold_paise >= 0),
  out_of_pocket_threshold_paise bigint not null default 2500000 check (out_of_pocket_threshold_paise >= 0),
  insurance_estimate_paise bigint not null default 0 check (insurance_estimate_paise >= 0),
  insurance_note text not null default 'Configured estimate only — not verified with an insurer.',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- APPEND-ONLY AUDIT LOG
-- -----------------------------------------------------------------------------
create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  previous_state jsonb,
  new_state jsonb,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_events_hospital_created
  on public.audit_events (hospital_id, created_at desc);

-- -----------------------------------------------------------------------------
-- QR ACCESS TOKENS (only SHA-256 hash stored, zero patient/bill data)
-- -----------------------------------------------------------------------------
create table if not exists public.qr_access_tokens (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  admission_id uuid not null references public.admissions(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- SIMULATED OTP VERIFICATION (Demo only — clearly labelled in UI)
-- -----------------------------------------------------------------------------
create table if not exists public.simulated_otps (
  id uuid primary key default gen_random_uuid(),
  phone_e164 text not null,
  otp_hash text not null,
  is_simulated boolean not null default true check (is_simulated = true),
  attempts integer not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_simulated_otps_phone_created
  on public.simulated_otps (phone_e164, created_at desc);

-- -----------------------------------------------------------------------------
-- IMMUTABILITY TRIGGERS (block UPDATE & DELETE for ALL roles)
-- -----------------------------------------------------------------------------
create or replace function public.prevent_row_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception '% is append-only. % operations are forbidden by BillLive integrity policy.', tg_table_name, tg_op
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_billing_events_immutable on public.billing_events;
create trigger trg_billing_events_immutable
  before update or delete on public.billing_events
  for each row execute function public.prevent_row_mutation();

drop trigger if exists trg_audit_events_immutable on public.audit_events;
create trigger trg_audit_events_immutable
  before update or delete on public.audit_events
  for each row execute function public.prevent_row_mutation();

drop trigger if exists trg_service_price_history_immutable on public.service_price_history;
create trigger trg_service_price_history_immutable
  before update or delete on public.service_price_history
  for each row execute function public.prevent_row_mutation();

-- Prevent users from changing their own role, hospital_id, or department_id
create or replace function public.prevent_role_self_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_role public.user_role;
begin
  if auth.uid() is null then
    -- Service role / migration context
    return new;
  end if;

  select role into v_caller_role from public.profiles where id = auth.uid();

  if (new.role is distinct from old.role
      or new.hospital_id is distinct from old.hospital_id
      or new.department_id is distinct from old.department_id)
     and v_caller_role is distinct from 'admin'
  then
    raise exception 'Only a hospital administrator can change role, hospital, or department assignments.'
      using errcode = '42501';
  end if;

  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_no_self_escalation on public.profiles;
create trigger trg_profiles_no_self_escalation
  before update on public.profiles
  for each row execute function public.prevent_role_self_escalation();

-- Validate billing_events reference integrity on insert
create or replace function public.validate_billing_event_integrity()
returns trigger
language plpgsql
as $$
declare
  v_orig public.billing_events%rowtype;
  v_adm_hospital uuid;
begin
  select hospital_id into v_adm_hospital from public.admissions where id = new.admission_id;
  if v_adm_hospital is null then
    raise exception 'Admission % not found.', new.admission_id;
  end if;
  if v_adm_hospital <> new.hospital_id then
    raise exception 'Cross-hospital billing event rejected.';
  end if;

  if new.event_type in ('REVERSAL', 'ADJUSTMENT') then
    select * into v_orig from public.billing_events where id = new.original_event_id;
    if v_orig.id is null then
      raise exception 'Original billing event % not found.', new.original_event_id;
    end if;
    if v_orig.admission_id <> new.admission_id or v_orig.hospital_id <> new.hospital_id then
      raise exception 'Correction must reference an event in the same admission and hospital.';
    end if;
    if v_orig.event_type <> 'CHARGE' then
      raise exception 'Only CHARGE events can be reversed or adjusted.';
    end if;
    if new.event_type = 'REVERSAL' and new.amount_paise <> -v_orig.amount_paise then
      raise exception 'Full reversal amount must exactly negate original charge (% paise).', v_orig.amount_paise;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_billing_events_validate on public.billing_events;
create trigger trg_billing_events_validate
  before insert on public.billing_events
  for each row execute function public.validate_billing_event_integrity();

-- Explicitly revoke UPDATE and DELETE on immutable ledger tables
revoke update, delete on public.billing_events from anon, authenticated, public;
revoke update, delete on public.audit_events from anon, authenticated, public;
revoke update, delete on public.service_price_history from anon, authenticated, public;
