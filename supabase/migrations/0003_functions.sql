-- =============================================================================
-- BillLive — 0003_functions.sql
-- Atomic server-side RPCs for financial integrity, approval gating, and Realtime
-- =============================================================================

-- Helper: generate readable reference IDs
create or replace function public.generate_reference_id(p_prefix text)
returns text
language sql
volatile
as $$
  select p_prefix || '-' || to_char(now() at time zone 'UTC', 'YYYYMMDD') || '-' || upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 6));
$$;

-- -----------------------------------------------------------------------------
-- 1. POST CHARGE (atomic, server-side price snapshot, dept-scoped, idempotent, approval-gated)
-- -----------------------------------------------------------------------------
create or replace function public.post_charge(
  p_admission_id uuid,
  p_service_id uuid,
  p_quantity integer,
  p_idempotency_key text,
  p_notes text default '',
  p_estimate_id uuid default null
)
returns public.billing_events
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
  v_adm public.admissions%rowtype;
  v_svc public.services%rowtype;
  v_hosp public.hospitals%rowtype;
  v_existing public.billing_events%rowtype;
  v_amount_paise bigint;
  v_requires_approval boolean;
  v_has_approval boolean := false;
  v_has_override boolean := false;
  v_created public.billing_events%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 8 then
    raise exception 'Valid idempotency key is required.';
  end if;

  -- Idempotency check: if already posted with this key, return existing row (double-click safe!)
  select * into v_existing from public.billing_events where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    return v_existing;
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('staff', 'billing', 'admin') then
    raise exception 'Only authorized staff, billing, or admin accounts can post charges.' using errcode = '42501';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be a positive integer.';
  end if;

  select * into v_adm from public.admissions where id = p_admission_id;
  if v_adm.id is null or v_adm.hospital_id <> v_actor.hospital_id then
    raise exception 'Admission not found in your hospital.' using errcode = '42501';
  end if;

  if v_adm.status <> 'active' then
    raise exception 'Charges can only be posted to an active admission (current status: %).', v_adm.status;
  end if;

  select * into v_svc from public.services where id = p_service_id and active = true;
  if v_svc.id is null or v_svc.hospital_id <> v_actor.hospital_id then
    raise exception 'Service not found or inactive in your hospital.';
  end if;

  -- HARD REQUIREMENT: staff can ONLY add charges for their OWN department!
  if v_actor.role = 'staff' and v_svc.department_id <> v_actor.department_id then
    raise exception 'Department restriction: staff can only post charges for services in their own department.'
      using errcode = '42501';
  end if;

  -- Server ALWAYS takes price from the hospital price catalogue (integer paise)
  v_amount_paise := v_svc.current_price_paise * p_quantity::bigint;
  if v_amount_paise <= 0 then
    raise exception 'Calculated charge amount must be greater than zero.';
  end if;

  select * into v_hosp from public.hospitals where id = v_actor.hospital_id;

  -- HARD REQUIREMENT: costly procedure approval gating
  v_requires_approval := v_svc.requires_approval or (v_amount_paise >= v_hosp.approval_threshold_paise);
  if v_requires_approval then
    if p_estimate_id is null then
      raise exception 'This procedure (₹%) requires patient cost acknowledgement or a logged emergency override before billing.',
        (v_amount_paise / 100.0)::numeric(12,2);
    end if;

    select exists (
      select 1
      from public.procedure_acknowledgements pa
      join public.procedure_estimates pe on pe.id = pa.estimate_id
      where pe.id = p_estimate_id
        and pe.admission_id = p_admission_id
        and pe.hospital_id = v_actor.hospital_id
        and pa.acknowledgement_status = 'acknowledged'
    ) into v_has_approval;

    select exists (
      select 1
      from public.emergency_overrides eo
      join public.procedure_estimates pe on pe.id = eo.estimate_id
      where pe.id = p_estimate_id
        and pe.admission_id = p_admission_id
        and pe.hospital_id = v_actor.hospital_id
    ) into v_has_override;

    if not (v_has_approval or v_has_override) then
      raise exception 'Cost estimate is not yet acknowledged by the patient and has no emergency override.';
    end if;
  end if;

  insert into public.billing_events (
    hospital_id,
    admission_id,
    department_id,
    service_id,
    estimate_id,
    event_type,
    reference_id,
    idempotency_key,
    service_name,
    category,
    description,
    quantity,
    unit_price_paise,
    amount_paise,
    created_by
  ) values (
    v_actor.hospital_id,
    p_admission_id,
    v_svc.department_id,
    v_svc.id,
    p_estimate_id,
    'CHARGE',
    public.generate_reference_id('CHG'),
    p_idempotency_key,
    v_svc.service_name,
    v_svc.category,
    coalesce(nullif(trim(p_notes), ''), v_svc.description),
    p_quantity,
    v_svc.current_price_paise,
    v_amount_paise,
    v_actor.id
  )
  returning * into v_created;

  insert into public.audit_events (
    hospital_id, actor_id, action, entity_type, entity_id, new_state, reason
  ) values (
    v_actor.hospital_id,
    v_actor.id,
    'CHARGE_POSTED',
    'billing_event',
    v_created.id,
    jsonb_build_object(
      'reference_id', v_created.reference_id,
      'service_name', v_created.service_name,
      'quantity', v_created.quantity,
      'unit_price_paise', v_created.unit_price_paise,
      'amount_paise', v_created.amount_paise,
      'estimate_id', v_created.estimate_id
    ),
    case when v_has_override then 'Billed under logged emergency override' else 'Standard catalogue charge' end
  );

  return v_created;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. POST REVERSAL (billing/admin only, single reversal per charge, mandatory reason)
-- -----------------------------------------------------------------------------
create or replace function public.post_reversal(
  p_original_event_id uuid,
  p_reason text,
  p_idempotency_key text
)
returns public.billing_events
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
  v_orig public.billing_events%rowtype;
  v_existing public.billing_events%rowtype;
  v_created public.billing_events%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'A clear reason (at least 5 characters) is mandatory for every reversal.';
  end if;

  select * into v_existing from public.billing_events where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    return v_existing;
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('billing', 'admin') then
    raise exception 'Only billing desk or admin accounts can reverse posted charges.' using errcode = '42501';
  end if;

  select * into v_orig from public.billing_events where id = p_original_event_id;
  if v_orig.id is null or v_orig.hospital_id <> v_actor.hospital_id then
    raise exception 'Original billing event not found in your hospital.' using errcode = '42501';
  end if;

  if v_orig.event_type <> 'CHARGE' then
    raise exception 'Only CHARGE events can be reversed.';
  end if;

  if exists (
    select 1 from public.billing_events
    where original_event_id = p_original_event_id and event_type = 'REVERSAL'
  ) then
    raise exception 'This charge (%) has already been reversed. A charge can be reversed only once.', v_orig.reference_id;
  end if;

  insert into public.billing_events (
    hospital_id,
    admission_id,
    department_id,
    service_id,
    original_event_id,
    event_type,
    reference_id,
    idempotency_key,
    service_name,
    category,
    description,
    quantity,
    unit_price_paise,
    amount_paise,
    reason,
    created_by
  ) values (
    v_orig.hospital_id,
    v_orig.admission_id,
    v_orig.department_id,
    v_orig.service_id,
    v_orig.id,
    'REVERSAL',
    public.generate_reference_id('REV'),
    p_idempotency_key,
    'Reversal: ' || v_orig.service_name,
    v_orig.category,
    'Full reversal of ' || v_orig.reference_id,
    v_orig.quantity,
    v_orig.unit_price_paise,
    -v_orig.amount_paise,
    trim(p_reason),
    v_actor.id
  )
  returning * into v_created;

  insert into public.audit_events (
    hospital_id, actor_id, action, entity_type, entity_id, previous_state, new_state, reason
  ) values (
    v_actor.hospital_id,
    v_actor.id,
    'CHARGE_REVERSED',
    'billing_event',
    v_created.id,
    jsonb_build_object('original_event_id', v_orig.id, 'original_reference_id', v_orig.reference_id, 'amount_paise', v_orig.amount_paise),
    jsonb_build_object('reversal_reference_id', v_created.reference_id, 'amount_paise', v_created.amount_paise),
    trim(p_reason)
  );

  return v_created;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. POST ADJUSTMENT (billing/admin only, partial credit/correction, mandatory reason)
-- -----------------------------------------------------------------------------
create or replace function public.post_adjustment(
  p_original_event_id uuid,
  p_adjustment_amount_paise bigint,
  p_reason text,
  p_idempotency_key text
)
returns public.billing_events
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
  v_orig public.billing_events%rowtype;
  v_existing public.billing_events%rowtype;
  v_created public.billing_events%rowtype;
  v_already_reversed boolean;
  v_net_for_charge bigint;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_adjustment_amount_paise is null or p_adjustment_amount_paise = 0 then
    raise exception 'Adjustment amount must be non-zero.';
  end if;

  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'A clear reason (at least 5 characters) is mandatory for every adjustment.';
  end if;

  select * into v_existing from public.billing_events where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    return v_existing;
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('billing', 'admin') then
    raise exception 'Only billing desk or admin accounts can post adjustments.' using errcode = '42501';
  end if;

  select * into v_orig from public.billing_events where id = p_original_event_id;
  if v_orig.id is null or v_orig.hospital_id <> v_actor.hospital_id then
    raise exception 'Original billing event not found in your hospital.' using errcode = '42501';
  end if;

  if v_orig.event_type <> 'CHARGE' then
    raise exception 'Adjustments can only reference CHARGE events.';
  end if;

  select exists (
    select 1 from public.billing_events
    where original_event_id = p_original_event_id and event_type = 'REVERSAL'
  ) into v_already_reversed;

  if v_already_reversed then
    raise exception 'Cannot adjust a charge that has already been fully reversed.';
  end if;

  select v_orig.amount_paise + coalesce(sum(amount_paise), 0)
  into v_net_for_charge
  from public.billing_events
  where original_event_id = p_original_event_id and event_type = 'ADJUSTMENT';

  if (v_net_for_charge + p_adjustment_amount_paise) < 0 then
    raise exception 'Negative adjustment exceeds the remaining net amount of this charge.';
  end if;

  insert into public.billing_events (
    hospital_id,
    admission_id,
    department_id,
    service_id,
    original_event_id,
    event_type,
    reference_id,
    idempotency_key,
    service_name,
    category,
    description,
    quantity,
    unit_price_paise,
    amount_paise,
    reason,
    created_by
  ) values (
    v_orig.hospital_id,
    v_orig.admission_id,
    v_orig.department_id,
    v_orig.service_id,
    v_orig.id,
    'ADJUSTMENT',
    public.generate_reference_id('ADJ'),
    p_idempotency_key,
    'Adjustment: ' || v_orig.service_name,
    v_orig.category,
    'Adjustment against ' || v_orig.reference_id,
    1,
    abs(p_adjustment_amount_paise),
    p_adjustment_amount_paise,
    trim(p_reason),
    v_actor.id
  )
  returning * into v_created;

  insert into public.audit_events (
    hospital_id, actor_id, action, entity_type, entity_id, previous_state, new_state, reason
  ) values (
    v_actor.hospital_id,
    v_actor.id,
    'CHARGE_ADJUSTED',
    'billing_event',
    v_created.id,
    jsonb_build_object('original_event_id', v_orig.id, 'previous_net_paise', v_net_for_charge),
    jsonb_build_object('adjustment_reference_id', v_created.reference_id, 'amount_paise', p_adjustment_amount_paise),
    trim(p_reason)
  );

  return v_created;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. RECORD DEPOSIT (billing/admin only)
-- -----------------------------------------------------------------------------
create or replace function public.record_deposit(
  p_admission_id uuid,
  p_amount_paise bigint,
  p_note text,
  p_idempotency_key text
)
returns public.billing_events
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
  v_adm public.admissions%rowtype;
  v_existing public.billing_events%rowtype;
  v_created public.billing_events%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'Deposit amount must be positive.';
  end if;

  select * into v_existing from public.billing_events where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    return v_existing;
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('billing', 'admin') then
    raise exception 'Only billing desk or admin accounts can record deposits.' using errcode = '42501';
  end if;

  select * into v_adm from public.admissions where id = p_admission_id;
  if v_adm.id is null or v_adm.hospital_id <> v_actor.hospital_id then
    raise exception 'Admission not found in your hospital.' using errcode = '42501';
  end if;

  insert into public.billing_events (
    hospital_id,
    admission_id,
    department_id,
    event_type,
    reference_id,
    idempotency_key,
    service_name,
    category,
    description,
    quantity,
    unit_price_paise,
    amount_paise,
    created_by
  ) values (
    v_actor.hospital_id,
    p_admission_id,
    v_adm.department_id,
    'DEPOSIT',
    public.generate_reference_id('DEP'),
    p_idempotency_key,
    'Advance Deposit',
    'Deposit',
    coalesce(nullif(trim(p_note), ''), 'Patient advance deposit received'),
    1,
    p_amount_paise,
    p_amount_paise,
    v_actor.id
  )
  returning * into v_created;

  insert into public.audit_events (
    hospital_id, actor_id, action, entity_type, entity_id, new_state, reason
  ) values (
    v_actor.hospital_id,
    v_actor.id,
    'DEPOSIT_RECORDED',
    'billing_event',
    v_created.id,
    jsonb_build_object('reference_id', v_created.reference_id, 'amount_paise', p_amount_paise),
    coalesce(nullif(trim(p_note), ''), 'Advance deposit')
  );

  return v_created;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. RESPOND TO PROCEDURE ESTIMATE (patient only) & EMERGENCY OVERRIDE (staff/billing/admin)
-- -----------------------------------------------------------------------------
create or replace function public.respond_to_estimate(
  p_estimate_id uuid,
  p_status public.acknowledgement_status,
  p_message text default null
)
returns public.procedure_acknowledgements
language plpgsql
security definer
set search_path = public
as $$
declare
  v_est public.procedure_estimates%rowtype;
  v_patient_id uuid;
  v_ack public.procedure_acknowledgements%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_est from public.procedure_estimates where id = p_estimate_id;
  if v_est.id is null or not public.is_patient_of_admission(v_est.admission_id) then
    raise exception 'Procedure estimate not found or unauthorized.' using errcode = '42501';
  end if;

  select a.patient_id into v_patient_id from public.admissions a where a.id = v_est.admission_id;

  insert into public.procedure_acknowledgements (
    hospital_id, estimate_id, patient_id, acknowledgement_status, clarification_message
  ) values (
    v_est.hospital_id, v_est.id, v_patient_id, p_status, nullif(trim(coalesce(p_message, '')), '')
  )
  returning * into v_ack;

  update public.procedure_estimates
  set status = p_status::text::public.estimate_status,
      updated_at = now()
  where id = v_est.id;

  insert into public.audit_events (
    hospital_id, actor_id, action, entity_type, entity_id, new_state, reason
  ) values (
    v_est.hospital_id,
    auth.uid(),
    'ESTIMATE_' || upper(p_status::text),
    'procedure_estimate',
    v_est.id,
    jsonb_build_object('acknowledgement_status', p_status, 'procedure_name', v_est.procedure_name, 'estimated_amount_paise', v_est.estimated_amount_paise),
    coalesce(nullif(trim(coalesce(p_message, '')), ''), 'Patient response to cost estimate')
  );

  return v_ack;
end;
$$;

create or replace function public.record_emergency_override(
  p_estimate_id uuid,
  p_reason text
)
returns public.emergency_overrides
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
  v_est public.procedure_estimates%rowtype;
  v_ov public.emergency_overrides%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'Emergency override requires a detailed clinical/operational reason (at least 10 characters).';
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('staff', 'billing', 'admin') then
    raise exception 'Unauthorized to record emergency override.' using errcode = '42501';
  end if;

  select * into v_est from public.procedure_estimates where id = p_estimate_id;
  if v_est.id is null or v_est.hospital_id <> v_actor.hospital_id then
    raise exception 'Procedure estimate not found in your hospital.' using errcode = '42501';
  end if;

  insert into public.emergency_overrides (
    hospital_id, estimate_id, staff_id, reason
  ) values (
    v_actor.hospital_id, v_est.id, v_actor.id, trim(p_reason)
  )
  returning * into v_ov;

  update public.procedure_estimates
  set status = 'overridden',
      updated_at = now()
  where id = v_est.id;

  insert into public.audit_events (
    hospital_id, actor_id, action, entity_type, entity_id, new_state, reason
  ) values (
    v_actor.hospital_id,
    v_actor.id,
    'EMERGENCY_OVERRIDE_RECORDED',
    'procedure_estimate',
    v_est.id,
    jsonb_build_object('override_id', v_ov.id, 'procedure_name', v_est.procedure_name),
    trim(p_reason)
  );

  return v_ov;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. AUTHORITATIVE ADMISSION SUMMARY (computed directly from immutable rows)
-- -----------------------------------------------------------------------------
create or replace function public.get_admission_summary(p_admission_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
  v_adm public.admissions%rowtype;
  v_charges bigint := 0;
  v_reversals bigint := 0;
  v_adjustments bigint := 0;
  v_deposits bigint := 0;
  v_refunds bigint := 0;
  v_net_bill bigint := 0;
  v_deposit_balance bigint := 0;
  v_charge_count integer := 0;
  v_open_queries integer := 0;
  v_pending_estimates integer := 0;
begin
  select * into v_adm from public.admissions where id = p_admission_id;
  if v_adm.id is null then
    raise exception 'Admission not found.';
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not (
    (v_actor.role in ('admin', 'billing', 'staff') and v_actor.hospital_id = v_adm.hospital_id)
    or public.is_patient_of_admission(p_admission_id)
  ) then
    raise exception 'Unauthorized to access this admission summary.' using errcode = '42501';
  end if;

  select
    coalesce(sum(amount_paise) filter (where event_type = 'CHARGE'), 0),
    coalesce(sum(amount_paise) filter (where event_type = 'REVERSAL'), 0),
    coalesce(sum(amount_paise) filter (where event_type = 'ADJUSTMENT'), 0),
    coalesce(sum(amount_paise) filter (where event_type = 'DEPOSIT'), 0),
    coalesce(sum(amount_paise) filter (where event_type = 'REFUND'), 0),
    count(*) filter (where event_type = 'CHARGE')
  into v_charges, v_reversals, v_adjustments, v_deposits, v_refunds, v_charge_count
  from public.billing_events
  where admission_id = p_admission_id;

  v_net_bill := v_charges + v_reversals + v_adjustments;
  v_deposit_balance := v_deposits + v_refunds;

  select count(*) into v_open_queries
  from public.billing_queries
  where admission_id = p_admission_id and status in ('open', 'under_review', 'responded');

  select count(*) into v_pending_estimates
  from public.procedure_estimates
  where admission_id = p_admission_id and status = 'pending';

  return jsonb_build_object(
    'admission_id', p_admission_id,
    'total_posted_charges_paise', v_charges,
    'total_reversals_paise', v_reversals,
    'total_adjustments_paise', v_adjustments,
    'net_bill_paise', v_net_bill,
    'total_deposits_paise', v_deposits,
    'total_refunds_paise', v_refunds,
    'deposit_balance_paise', v_deposit_balance,
    'remaining_deposit_paise', greatest(v_deposit_balance - v_net_bill, 0),
    'estimated_liability_paise', greatest(v_net_bill - v_deposit_balance, 0),
    'charge_count', v_charge_count,
    'open_queries_count', v_open_queries,
    'pending_estimates_count', v_pending_estimates
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. UPDATE SERVICE PRICE (admin only, appends immutable price history row)
-- -----------------------------------------------------------------------------
create or replace function public.update_service_price(
  p_service_id uuid,
  p_new_price_paise bigint,
  p_reason text
)
returns public.services
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
  v_svc public.services%rowtype;
  v_updated public.services%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_new_price_paise is null or p_new_price_paise < 0 then
    raise exception 'Price must be non-negative integer paise.';
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role <> 'admin' then
    raise exception 'Only hospital administrators can update catalogue prices.' using errcode = '42501';
  end if;

  select * into v_svc from public.services where id = p_service_id;
  if v_svc.id is null or v_svc.hospital_id <> v_actor.hospital_id then
    raise exception 'Service not found in your hospital.' using errcode = '42501';
  end if;

  update public.services
  set current_price_paise = p_new_price_paise,
      updated_at = now()
  where id = p_service_id
  returning * into v_updated;

  insert into public.service_price_history (
    hospital_id, service_id, price_paise, changed_by, reason
  ) values (
    v_actor.hospital_id,
    p_service_id,
    p_new_price_paise,
    v_actor.id,
    coalesce(nullif(trim(p_reason), ''), 'Catalogue price update')
  );

  insert into public.audit_events (
    hospital_id, actor_id, action, entity_type, entity_id, previous_state, new_state, reason
  ) values (
    v_actor.hospital_id,
    v_actor.id,
    'SERVICE_PRICE_UPDATED',
    'service',
    p_service_id,
    jsonb_build_object('service_name', v_svc.service_name, 'price_paise', v_svc.current_price_paise),
    jsonb_build_object('service_name', v_svc.service_name, 'price_paise', p_new_price_paise),
    coalesce(nullif(trim(p_reason), ''), 'Catalogue price update')
  );

  return v_updated;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. REALTIME PUBLICATION (publish relevant tables for live updates)
-- -----------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.billing_events;
exception when duplicate_object then null; end $$;

do $$
begin
  alter publication supabase_realtime add table public.billing_queries;
exception when duplicate_object then null; end $$;

do $$
begin
  alter publication supabase_realtime add table public.billing_query_messages;
exception when duplicate_object then null; end $$;

do $$
begin
  alter publication supabase_realtime add table public.procedure_estimates;
exception when duplicate_object then null; end $$;

do $$
begin
  alter publication supabase_realtime add table public.procedure_acknowledgements;
exception when duplicate_object then null; end $$;
