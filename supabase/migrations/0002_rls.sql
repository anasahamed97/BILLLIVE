-- =============================================================================
-- BillLive — 0002_rls.sql
-- Strict PostgreSQL Row Level Security for hospital, department, and patient isolation
-- Roles: admin, staff, billing, patient
-- =============================================================================

-- Helper functions (security definer, stable, safe search_path)
create or replace function public.current_user_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and active = true;
$$;

create or replace function public.current_user_hospital_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select hospital_id from public.profiles where id = auth.uid() and active = true;
$$;

create or replace function public.current_user_department_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select department_id from public.profiles where id = auth.uid() and active = true;
$$;

create or replace function public.is_patient_of_admission(p_admission_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admissions a
    join public.patients p on p.id = a.patient_id
    where a.id = p_admission_id
      and p.profile_id = auth.uid()
  );
$$;

-- Enable RLS on ALL tables
alter table public.hospitals enable row level security;
alter table public.departments enable row level security;
alter table public.profiles enable row level security;
alter table public.patients enable row level security;
alter table public.admissions enable row level security;
alter table public.services enable row level security;
alter table public.service_price_history enable row level security;
alter table public.procedure_estimates enable row level security;
alter table public.procedure_acknowledgements enable row level security;
alter table public.emergency_overrides enable row level security;
alter table public.billing_events enable row level security;
alter table public.billing_queries enable row level security;
alter table public.billing_query_messages enable row level security;
alter table public.financial_thresholds enable row level security;
alter table public.audit_events enable row level security;
alter table public.qr_access_tokens enable row level security;
alter table public.simulated_otps enable row level security;

-- Force RLS even for table owners where appropriate (except superuser)
alter table public.billing_events force row level security;
alter table public.patients force row level security;
alter table public.admissions force row level security;

-- -----------------------------------------------------------------------------
-- HOSPITALS
-- -----------------------------------------------------------------------------
create policy hospitals_select_same_hospital on public.hospitals
  for select to authenticated
  using (id = public.current_user_hospital_id());

create policy hospitals_update_admin on public.hospitals
  for update to authenticated
  using (id = public.current_user_hospital_id() and public.current_user_role() = 'admin')
  with check (id = public.current_user_hospital_id() and public.current_user_role() = 'admin');

-- -----------------------------------------------------------------------------
-- DEPARTMENTS
-- -----------------------------------------------------------------------------
create policy departments_select_same_hospital on public.departments
  for select to authenticated
  using (hospital_id = public.current_user_hospital_id());

create policy departments_manage_admin on public.departments
  for all to authenticated
  using (hospital_id = public.current_user_hospital_id() and public.current_user_role() = 'admin')
  with check (hospital_id = public.current_user_hospital_id() and public.current_user_role() = 'admin');

-- -----------------------------------------------------------------------------
-- PROFILES
-- -----------------------------------------------------------------------------
create policy profiles_select_self_or_hospital_admin on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (
      hospital_id = public.current_user_hospital_id()
      and public.current_user_role() in ('admin', 'billing', 'staff')
    )
  );

create policy profiles_insert_admin_only on public.profiles
  for insert to authenticated
  with check (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() = 'admin'
  );

create policy profiles_update_self_name_or_admin on public.profiles
  for update to authenticated
  using (
    id = auth.uid()
    or (hospital_id = public.current_user_hospital_id() and public.current_user_role() = 'admin')
  )
  with check (
    (id = auth.uid() and hospital_id = public.current_user_hospital_id())
    or (hospital_id = public.current_user_hospital_id() and public.current_user_role() = 'admin')
  );

-- -----------------------------------------------------------------------------
-- PATIENTS (Strict isolation: patient A CANNOT read patient B)
-- -----------------------------------------------------------------------------
create policy patients_select_authorized on public.patients
  for select to authenticated
  using (
    (profile_id = auth.uid())
    or (
      hospital_id = public.current_user_hospital_id()
      and public.current_user_role() in ('admin', 'billing', 'staff')
    )
  );

create policy patients_insert_admin_or_billing on public.patients
  for insert to authenticated
  with check (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing')
  );

create policy patients_update_admin_only on public.patients
  for update to authenticated
  using (hospital_id = public.current_user_hospital_id() and public.current_user_role() = 'admin')
  with check (hospital_id = public.current_user_hospital_id() and public.current_user_role() = 'admin');

-- -----------------------------------------------------------------------------
-- ADMISSIONS
-- -----------------------------------------------------------------------------
create policy admissions_select_authorized on public.admissions
  for select to authenticated
  using (
    (
      hospital_id = public.current_user_hospital_id()
      and public.current_user_role() in ('admin', 'billing', 'staff')
    )
    or public.is_patient_of_admission(id)
  );

create policy admissions_manage_admin_or_billing on public.admissions
  for all to authenticated
  using (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing')
  )
  with check (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing')
  );

-- -----------------------------------------------------------------------------
-- SERVICES & PRICE HISTORY
-- -----------------------------------------------------------------------------
create policy services_select_same_hospital on public.services
  for select to authenticated
  using (hospital_id = public.current_user_hospital_id());

create policy services_manage_admin_only on public.services
  for all to authenticated
  using (hospital_id = public.current_user_hospital_id() and public.current_user_role() = 'admin')
  with check (hospital_id = public.current_user_hospital_id() and public.current_user_role() = 'admin');

create policy price_history_select_staff_admin_billing on public.service_price_history
  for select to authenticated
  using (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing', 'staff')
  );

create policy price_history_insert_admin_only on public.service_price_history
  for insert to authenticated
  with check (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() = 'admin'
  );

-- -----------------------------------------------------------------------------
-- BILLING EVENTS (INSERT-ONLY via authorized server RPC; strict patient isolation)
-- NO direct UPDATE or DELETE policies exist!
-- -----------------------------------------------------------------------------
create policy billing_events_select_authorized on public.billing_events
  for select to authenticated
  using (
    (
      hospital_id = public.current_user_hospital_id()
      and public.current_user_role() in ('admin', 'billing', 'staff')
    )
    or public.is_patient_of_admission(admission_id)
  );

-- Direct client INSERT is intentionally locked down so clients MUST use validated RPCs
-- (post_charge, post_reversal, post_adjustment, record_deposit).
-- RPCs run as security definer and perform full role/department/price/approval checks.
create policy billing_events_no_direct_insert on public.billing_events
  for insert to authenticated
  with check (false);

-- -----------------------------------------------------------------------------
-- PROCEDURE ESTIMATES, ACKNOWLEDGEMENTS & EMERGENCY OVERRIDES
-- -----------------------------------------------------------------------------
create policy estimates_select_authorized on public.procedure_estimates
  for select to authenticated
  using (
    (
      hospital_id = public.current_user_hospital_id()
      and public.current_user_role() in ('admin', 'billing', 'staff')
    )
    or public.is_patient_of_admission(admission_id)
  );

create policy estimates_insert_staff_billing_admin on public.procedure_estimates
  for insert to authenticated
  with check (
    hospital_id = public.current_user_hospital_id()
    and (
      public.current_user_role() in ('admin', 'billing')
      or (public.current_user_role() = 'staff' and department_id = public.current_user_department_id())
    )
  );

create policy acknowledgements_select_authorized on public.procedure_acknowledgements
  for select to authenticated
  using (
    (
      hospital_id = public.current_user_hospital_id()
      and public.current_user_role() in ('admin', 'billing', 'staff')
    )
    or exists (
      select 1 from public.patients p
      where p.id = patient_id and p.profile_id = auth.uid()
    )
  );

create policy acknowledgements_insert_patient_only on public.procedure_acknowledgements
  for insert to authenticated
  with check (
    public.current_user_role() = 'patient'
    and exists (
      select 1 from public.patients p
      where p.id = patient_id
        and p.profile_id = auth.uid()
        and p.hospital_id = hospital_id
    )
  );

create policy overrides_select_authorized on public.emergency_overrides
  for select to authenticated
  using (
    (
      hospital_id = public.current_user_hospital_id()
      and public.current_user_role() in ('admin', 'billing', 'staff')
    )
    or exists (
      select 1 from public.procedure_estimates e
      where e.id = estimate_id and public.is_patient_of_admission(e.admission_id)
    )
  );

create policy overrides_insert_staff_billing_admin on public.emergency_overrides
  for insert to authenticated
  with check (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing', 'staff')
    and staff_id = auth.uid()
  );

-- -----------------------------------------------------------------------------
-- BILLING QUERIES & MESSAGES
-- -----------------------------------------------------------------------------
create policy queries_select_authorized on public.billing_queries
  for select to authenticated
  using (
    (
      hospital_id = public.current_user_hospital_id()
      and public.current_user_role() in ('admin', 'billing', 'staff')
    )
    or public.is_patient_of_admission(admission_id)
  );

create policy queries_insert_patient_own on public.billing_queries
  for insert to authenticated
  with check (
    public.current_user_role() = 'patient'
    and public.is_patient_of_admission(admission_id)
    and exists (
      select 1 from public.patients p
      where p.id = patient_id and p.profile_id = auth.uid()
    )
  );

create policy queries_update_billing_admin on public.billing_queries
  for update to authenticated
  using (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing')
  )
  with check (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing')
  );

create policy query_messages_select_authorized on public.billing_query_messages
  for select to authenticated
  using (
    exists (
      select 1 from public.billing_queries q
      where q.id = query_id
        and (
          (q.hospital_id = public.current_user_hospital_id() and public.current_user_role() in ('admin', 'billing', 'staff'))
          or public.is_patient_of_admission(q.admission_id)
        )
    )
  );

create policy query_messages_insert_authorized on public.billing_query_messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.billing_queries q
      where q.id = query_id
        and q.hospital_id = hospital_id
        and (
          (q.hospital_id = public.current_user_hospital_id() and public.current_user_role() in ('admin', 'billing'))
          or public.is_patient_of_admission(q.admission_id)
        )
    )
  );

-- -----------------------------------------------------------------------------
-- FINANCIAL THRESHOLDS
-- -----------------------------------------------------------------------------
create policy thresholds_select_authorized on public.financial_thresholds
  for select to authenticated
  using (
    (
      hospital_id = public.current_user_hospital_id()
      and public.current_user_role() in ('admin', 'billing', 'staff')
    )
    or public.is_patient_of_admission(admission_id)
  );

create policy thresholds_manage_admin_billing on public.financial_thresholds
  for all to authenticated
  using (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing')
  )
  with check (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing')
  );

-- -----------------------------------------------------------------------------
-- AUDIT EVENTS (append-only, read by admin & billing only for their hospital)
-- -----------------------------------------------------------------------------
create policy audit_select_admin_billing on public.audit_events
  for select to authenticated
  using (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing')
  );

create policy audit_no_direct_insert on public.audit_events
  for insert to authenticated
  with check (false);

-- -----------------------------------------------------------------------------
-- QR ACCESS TOKENS & SIMULATED OTPS (server-only via service role)
-- -----------------------------------------------------------------------------
create policy qr_tokens_select_admin_billing on public.qr_access_tokens
  for select to authenticated
  using (
    hospital_id = public.current_user_hospital_id()
    and public.current_user_role() in ('admin', 'billing')
  );

create policy qr_tokens_no_client_write on public.qr_access_tokens
  for insert to authenticated
  with check (false);

create policy simulated_otps_server_only on public.simulated_otps
  for all to authenticated, anon
  using (false)
  with check (false);
