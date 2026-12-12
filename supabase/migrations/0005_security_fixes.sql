-- =============================================================================
-- BillLive — 0005_security_fixes.sql
-- Consolidated security & financial-integrity hardening migration
-- =============================================================================

-- -----------------------------------------------------------------------------
-- FIX 1: Prevent patient account takeover via profiles update
-- -----------------------------------------------------------------------------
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
    return new;
  end if;

  select role into v_caller_role from public.profiles where id = auth.uid() and active = true;

  if (
    new.email is distinct from old.email
    or new.phone_e164 is distinct from old.phone_e164
    or new.role is distinct from old.role
    or new.hospital_id is distinct from old.hospital_id
    or new.department_id is distinct from old.department_id
    or new.active is distinct from old.active
  ) and v_caller_role is distinct from 'admin'
  then
    raise exception 'Only a hospital administrator can change email, phone, role, hospital, department, or active status.'
      using errcode = '42501';
  end if;

  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- FIX 2: Single-use estimate index & approval-gated post_charge (with Fix 4 idempotency)
-- -----------------------------------------------------------------------------
create unique index if not exists idx_billing_events_single_estimate
  on public.billing_events (estimate_id)
  where estimate_id is not null and event_type = 'CHARGE';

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
  v_est public.procedure_estimates%rowtype;
  v_amount_paise bigint;
  v_requires_approval boolean;
  v_has_approval boolean := false;
  v_has_override boolean := false;
  v_created public.billing_events%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('staff', 'billing', 'admin') then
    raise exception 'Only authorized staff, billing, or admin accounts can post charges.' using errcode = '42501';
  end if;

  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 8 then
    raise exception 'Valid idempotency key is required.';
  end if;

  select * into v_existing from public.billing_events where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.hospital_id <> v_actor.hospital_id then
      raise exception 'Idempotency key not accessible.' using errcode = '42501';
    end if;
    if v_existing.event_type <> 'CHARGE'
       or v_existing.admission_id <> p_admission_id
       or v_existing.service_id is distinct from p_service_id
       or v_existing.quantity <> p_quantity
       or v_existing.estimate_id is distinct from p_estimate_id
    then
      raise exception 'Idempotency key already used for a different operation or payload.';
    end if;
    return v_existing;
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

  if v_actor.role = 'staff' and v_svc.department_id <> v_actor.department_id then
    raise exception 'Department restriction: staff can only post charges for services in their own department.'
      using errcode = '42501';
  end if;

  v_amount_paise := v_svc.current_price_paise * p_quantity::bigint;
  if v_amount_paise <= 0 then
    raise exception 'Calculated charge amount must be greater than zero.';
  end if;

  select * into v_hosp from public.hospitals where id = v_actor.hospital_id;

  v_requires_approval := v_svc.requires_approval or (v_amount_paise >= v_hosp.approval_threshold_paise);
  if v_requires_approval then
    if p_estimate_id is null then
      raise exception 'This procedure (₹%) requires patient cost acknowledgement or a logged emergency override before billing.',
        (v_amount_paise / 100.0)::numeric(12,2);
    end if;

    select * into v_est
    from public.procedure_estimates
    where id = p_estimate_id
    for update;

    if v_est.id is null or v_est.admission_id <> p_admission_id or v_est.hospital_id <> v_actor.hospital_id then
      raise exception 'Procedure estimate not found for this admission and hospital.';
    end if;

    if v_est.service_id is distinct from p_service_id then
      raise exception 'Procedure estimate does not match the selected service.';
    end if;

    if v_est.estimated_amount_paise <> v_amount_paise then
      raise exception 'Procedure estimate amount (% paise) does not match charge amount (% paise).',
        v_est.estimated_amount_paise, v_amount_paise;
    end if;

    if v_est.expires_at <= now() then
      raise exception 'Procedure estimate has expired.';
    end if;

    if v_est.status not in ('acknowledged', 'overridden') then
      raise exception 'Procedure estimate current status (%) is not approved for billing.', v_est.status;
    end if;

    if exists (
      select 1 from public.billing_events
      where estimate_id = p_estimate_id and event_type = 'CHARGE'
    ) then
      raise exception 'This procedure estimate has already been used for a charge.';
    end if;

    if v_est.status = 'acknowledged' then
      select exists (
        select 1
        from public.procedure_acknowledgements pa
        where pa.estimate_id = p_estimate_id
          and pa.patient_id = v_adm.patient_id
          and pa.hospital_id = v_actor.hospital_id
          and pa.acknowledgement_status = 'acknowledged'
      ) into v_has_approval;

      if not v_has_approval then
        raise exception 'No acknowledgement found from this admission''s own patient.';
      end if;
    elsif v_est.status = 'overridden' then
      select exists (
        select 1
        from public.emergency_overrides eo
        where eo.estimate_id = p_estimate_id
          and eo.hospital_id = v_actor.hospital_id
      ) into v_has_override;

      if not v_has_override then
        raise exception 'Estimate marked overridden but no emergency override record exists.';
      end if;
    end if;
  end if;

  insert into public.billing_events (
    hospital_id, admission_id, department_id, service_id, estimate_id,
    event_type, reference_id, idempotency_key, service_name, category,
    description, quantity, unit_price_paise, amount_paise, created_by
  ) values (
    v_actor.hospital_id, p_admission_id, v_svc.department_id, v_svc.id, p_estimate_id,
    'CHARGE', public.generate_reference_id('CHG'), p_idempotency_key, v_svc.service_name, v_svc.category,
    coalesce(nullif(trim(p_notes), ''), v_svc.description), p_quantity, v_svc.current_price_paise, v_amount_paise, v_actor.id
  )
  returning * into v_created;

  insert into public.audit_events (hospital_id, actor_id, action, entity_type, entity_id, new_state, reason)
  values (
    v_actor.hospital_id, v_actor.id, 'CHARGE_POSTED', 'billing_event', v_created.id,
    jsonb_build_object('reference_id', v_created.reference_id, 'service_name', v_created.service_name, 'quantity', v_created.quantity, 'unit_price_paise', v_created.unit_price_paise, 'amount_paise', v_created.amount_paise, 'estimate_id', v_created.estimate_id),
    case when v_has_override then 'Billed under logged emergency override' else 'Standard catalogue charge' end
  );

  return v_created;
end;
$$;

-- -----------------------------------------------------------------------------
-- FIX 3 & FIX 4: Safe reversal after adjustment, row locking, idempotency checks
-- -----------------------------------------------------------------------------
create or replace function public.validate_billing_event_integrity()
returns trigger
language plpgsql
as $$
declare
  v_orig public.billing_events%rowtype;
  v_adm_hospital uuid;
  v_remaining_net bigint;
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
    if new.event_type = 'REVERSAL' then
      select v_orig.amount_paise + coalesce(sum(amount_paise), 0)
      into v_remaining_net
      from public.billing_events
      where original_event_id = v_orig.id and event_type = 'ADJUSTMENT';

      if v_remaining_net <= 0 then
        raise exception 'Charge has no remaining positive net amount to reverse.';
      end if;
      if new.amount_paise <> -v_remaining_net then
        raise exception 'Reversal amount must exactly negate remaining net (% paise).', v_remaining_net;
      end if;
    end if;
  end if;

  return new;
end;
$$;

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
  v_remaining_net bigint;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('billing', 'admin') then
    raise exception 'Only billing desk or admin accounts can reverse posted charges.' using errcode = '42501';
  end if;

  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'A clear reason (at least 5 characters) is mandatory for every reversal.';
  end if;

  select * into v_existing from public.billing_events where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.hospital_id <> v_actor.hospital_id then
      raise exception 'Idempotency key not accessible.' using errcode = '42501';
    end if;
    if v_existing.event_type <> 'REVERSAL'
       or v_existing.original_event_id is distinct from p_original_event_id
    then
      raise exception 'Idempotency key already used for a different operation or payload.';
    end if;
    return v_existing;
  end if;

  select * into v_orig from public.billing_events where id = p_original_event_id for update;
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

  select v_orig.amount_paise + coalesce(sum(amount_paise), 0)
  into v_remaining_net
  from public.billing_events
  where original_event_id = p_original_event_id and event_type = 'ADJUSTMENT';

  if v_remaining_net <= 0 then
    raise exception 'This charge (%) has no remaining positive net balance to reverse.', v_orig.reference_id;
  end if;

  insert into public.billing_events (
    hospital_id, admission_id, department_id, service_id, original_event_id,
    event_type, reference_id, idempotency_key, service_name, category,
    description, quantity, unit_price_paise, amount_paise, reason, created_by
  ) values (
    v_orig.hospital_id, v_orig.admission_id, v_orig.department_id, v_orig.service_id, v_orig.id,
    'REVERSAL', public.generate_reference_id('REV'), p_idempotency_key, 'Reversal: ' || v_orig.service_name, v_orig.category,
    'Full reversal of remaining net for ' || v_orig.reference_id, v_orig.quantity, v_orig.unit_price_paise, -v_remaining_net, trim(p_reason), v_actor.id
  )
  returning * into v_created;

  insert into public.audit_events (hospital_id, actor_id, action, entity_type, entity_id, previous_state, new_state, reason)
  values (
    v_actor.hospital_id, v_actor.id, 'CHARGE_REVERSED', 'billing_event', v_created.id,
    jsonb_build_object('original_event_id', v_orig.id, 'original_amount_paise', v_orig.amount_paise, 'remaining_net_paise', v_remaining_net),
    jsonb_build_object('reversal_reference_id', v_created.reference_id, 'amount_paise', v_created.amount_paise),
    trim(p_reason)
  );

  return v_created;
end;
$$;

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

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('billing', 'admin') then
    raise exception 'Only billing desk or admin accounts can post adjustments.' using errcode = '42501';
  end if;

  if p_adjustment_amount_paise is null or p_adjustment_amount_paise = 0 then
    raise exception 'Adjustment amount must be non-zero.';
  end if;

  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'A clear reason (at least 5 characters) is mandatory for every adjustment.';
  end if;

  select * into v_existing from public.billing_events where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.hospital_id <> v_actor.hospital_id then
      raise exception 'Idempotency key not accessible.' using errcode = '42501';
    end if;
    if v_existing.event_type <> 'ADJUSTMENT'
       or v_existing.original_event_id is distinct from p_original_event_id
       or v_existing.amount_paise <> p_adjustment_amount_paise
    then
      raise exception 'Idempotency key already used for a different operation or payload.';
    end if;
    return v_existing;
  end if;

  select * into v_orig from public.billing_events where id = p_original_event_id for update;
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
    hospital_id, admission_id, department_id, service_id, original_event_id,
    event_type, reference_id, idempotency_key, service_name, category,
    description, quantity, unit_price_paise, amount_paise, reason, created_by
  ) values (
    v_orig.hospital_id, v_orig.admission_id, v_orig.department_id, v_orig.service_id, v_orig.id,
    'ADJUSTMENT', public.generate_reference_id('ADJ'), p_idempotency_key, 'Adjustment: ' || v_orig.service_name, v_orig.category,
    'Adjustment against ' || v_orig.reference_id, 1, abs(p_adjustment_amount_paise), p_adjustment_amount_paise, trim(p_reason), v_actor.id
  )
  returning * into v_created;

  insert into public.audit_events (hospital_id, actor_id, action, entity_type, entity_id, previous_state, new_state, reason)
  values (
    v_actor.hospital_id, v_actor.id, 'CHARGE_ADJUSTED', 'billing_event', v_created.id,
    jsonb_build_object('original_event_id', v_orig.id, 'previous_net_paise', v_net_for_charge),
    jsonb_build_object('adjustment_reference_id', v_created.reference_id, 'amount_paise', p_adjustment_amount_paise),
    trim(p_reason)
  );

  return v_created;
end;
$$;

-- -----------------------------------------------------------------------------
-- FIX 5: Row-level security gaps
-- -----------------------------------------------------------------------------
drop policy if exists acknowledgements_insert_patient_only on public.procedure_acknowledgements;
drop policy if exists acknowledgements_no_direct_insert on public.procedure_acknowledgements;
create policy acknowledgements_no_direct_insert on public.procedure_acknowledgements
  for insert to authenticated
  with check (false);

drop policy if exists overrides_insert_staff_billing_admin on public.emergency_overrides;
drop policy if exists overrides_no_direct_insert on public.emergency_overrides;
create policy overrides_no_direct_insert on public.emergency_overrides
  for insert to authenticated
  with check (false);

drop policy if exists query_messages_insert_authorized on public.billing_query_messages;
create policy query_messages_insert_authorized on public.billing_query_messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.billing_queries q
      where q.id = billing_query_messages.query_id
        and q.hospital_id = billing_query_messages.hospital_id
        and (
          (q.hospital_id = public.current_user_hospital_id() and public.current_user_role() in ('admin', 'billing'))
          or public.is_patient_of_admission(q.admission_id)
        )
    )
  );

drop policy if exists queries_insert_patient_own on public.billing_queries;
create policy queries_insert_patient_own on public.billing_queries
  for insert to authenticated
  with check (
    public.current_user_role() = 'patient'
    and public.is_patient_of_admission(billing_queries.admission_id)
    and exists (
      select 1 from public.patients p
      where p.id = billing_queries.patient_id
        and p.profile_id = auth.uid()
        and p.hospital_id = billing_queries.hospital_id
    )
    and exists (
      select 1 from public.billing_events be
      where be.id = billing_queries.billing_event_id
        and be.admission_id = billing_queries.admission_id
        and be.hospital_id = billing_queries.hospital_id
    )
  );

create or replace function public.validate_billing_query_integrity()
returns trigger
language plpgsql
as $$
declare
  v_ev public.billing_events%rowtype;
begin
  select * into v_ev from public.billing_events where id = new.billing_event_id;
  if v_ev.id is null then
    raise exception 'Billing event % not found.', new.billing_event_id;
  end if;
  if v_ev.admission_id <> new.admission_id or v_ev.hospital_id <> new.hospital_id then
    raise exception 'Billing query event must belong to the same admission and hospital.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_billing_queries_same_admission on public.billing_queries;
create trigger trg_billing_queries_same_admission
  before insert or update on public.billing_queries
  for each row execute function public.validate_billing_query_integrity();

-- -----------------------------------------------------------------------------
-- FIX 6: Atomic OTP rate limiting & consumption (service_role only)
-- -----------------------------------------------------------------------------
create or replace function public.request_simulated_otp(
  p_phone_e164 text,
  p_otp_hash text,
  p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recent_count integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('otp:' || p_phone_e164));

  select count(*) into v_recent_count
  from public.simulated_otps
  where phone_e164 = p_phone_e164
    and created_at > now() - interval '10 minutes';

  if v_recent_count >= 3 then
    raise exception 'Too many OTP requests for this phone number. Please wait 10 minutes.'
      using errcode = 'P0001';
  end if;

  update public.simulated_otps
  set consumed_at = now()
  where phone_e164 = p_phone_e164
    and consumed_at is null;

  insert into public.simulated_otps (phone_e164, otp_hash, is_simulated, expires_at)
  values (p_phone_e164, p_otp_hash, true, p_expires_at)
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.consume_simulated_otp(
  p_phone_e164 text,
  p_otp_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.simulated_otps%rowtype;
begin
  select * into v_row
  from public.simulated_otps
  where phone_e164 = p_phone_e164
    and consumed_at is null
  order by created_at desc
  limit 1
  for update;

  if v_row.id is null then
    return jsonb_build_object('ok', false, 'status', 401, 'error', 'No active OTP found. Request a new code.');
  end if;

  if v_row.expires_at <= now() then
    update public.simulated_otps set consumed_at = now() where id = v_row.id;
    return jsonb_build_object('ok', false, 'status', 401, 'error', 'OTP has expired.');
  end if;

  if v_row.attempts >= 5 then
    return jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many invalid attempts. Request a new OTP.');
  end if;

  if v_row.otp_hash <> p_otp_hash then
    update public.simulated_otps set attempts = attempts + 1 where id = v_row.id;
    return jsonb_build_object('ok', false, 'status', 401, 'error', 'Incorrect verification code.');
  end if;

  update public.simulated_otps
  set consumed_at = now()
  where id = v_row.id
    and consumed_at is null;

  if not found then
    return jsonb_build_object('ok', false, 'status', 401, 'error', 'OTP already used.');
  end if;

  return jsonb_build_object('ok', true, 'status', 200);
end;
$$;

revoke all on function public.request_simulated_otp(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.request_simulated_otp(text, text, timestamptz) to service_role;

revoke all on function public.consume_simulated_otp(text, text) from public, anon, authenticated;
grant execute on function public.consume_simulated_otp(text, text) to service_role;

-- -----------------------------------------------------------------------------
-- FIX 7: Block deposits on discharged admissions & add record_refund RPC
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

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('billing', 'admin') then
    raise exception 'Only billing desk or admin accounts can record deposits.' using errcode = '42501';
  end if;

  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'Deposit amount must be positive.';
  end if;

  select * into v_existing from public.billing_events where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.hospital_id <> v_actor.hospital_id then
      raise exception 'Idempotency key not accessible.' using errcode = '42501';
    end if;
    if v_existing.event_type <> 'DEPOSIT'
       or v_existing.admission_id <> p_admission_id
       or v_existing.amount_paise <> p_amount_paise
    then
      raise exception 'Idempotency key already used for a different operation or payload.';
    end if;
    return v_existing;
  end if;

  select * into v_adm from public.admissions where id = p_admission_id for update;
  if v_adm.id is null or v_adm.hospital_id <> v_actor.hospital_id then
    raise exception 'Admission not found in your hospital.' using errcode = '42501';
  end if;

  if v_adm.status = 'discharged' then
    raise exception 'Deposits cannot be recorded on a discharged admission.';
  end if;

  insert into public.billing_events (
    hospital_id, admission_id, department_id, event_type, reference_id,
    idempotency_key, service_name, category, description, quantity,
    unit_price_paise, amount_paise, created_by
  ) values (
    v_actor.hospital_id, p_admission_id, v_adm.department_id, 'DEPOSIT', public.generate_reference_id('DEP'),
    p_idempotency_key, 'Advance Deposit', 'Deposit', coalesce(nullif(trim(p_note), ''), 'Patient advance deposit received'), 1,
    p_amount_paise, p_amount_paise, v_actor.id
  )
  returning * into v_created;

  insert into public.audit_events (hospital_id, actor_id, action, entity_type, entity_id, new_state, reason)
  values (
    v_actor.hospital_id, v_actor.id, 'DEPOSIT_RECORDED', 'billing_event', v_created.id,
    jsonb_build_object('reference_id', v_created.reference_id, 'amount_paise', p_amount_paise),
    coalesce(nullif(trim(p_note), ''), 'Advance deposit')
  );

  return v_created;
end;
$$;

create or replace function public.record_refund(
  p_admission_id uuid,
  p_amount_paise bigint,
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
  v_adm public.admissions%rowtype;
  v_existing public.billing_events%rowtype;
  v_created public.billing_events%rowtype;
  v_net_bill bigint := 0;
  v_deposit_balance bigint := 0;
  v_unused_deposit bigint := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_actor from public.profiles where id = auth.uid() and active = true;
  if v_actor.id is null or v_actor.role not in ('billing', 'admin') then
    raise exception 'Only billing desk or admin accounts can issue refunds.' using errcode = '42501';
  end if;

  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'Refund amount must be positive integer paise.';
  end if;

  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'A clear reason (at least 5 characters) is mandatory for every refund.';
  end if;

  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 8 then
    raise exception 'Valid idempotency key is required.';
  end if;

  select * into v_existing from public.billing_events where idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.hospital_id <> v_actor.hospital_id then
      raise exception 'Idempotency key not accessible.' using errcode = '42501';
    end if;
    if v_existing.event_type <> 'REFUND'
       or v_existing.admission_id <> p_admission_id
       or v_existing.amount_paise <> -p_amount_paise
    then
      raise exception 'Idempotency key already used for a different operation or payload.';
    end if;
    return v_existing;
  end if;

  select * into v_adm from public.admissions where id = p_admission_id for update;
  if v_adm.id is null or v_adm.hospital_id <> v_actor.hospital_id then
    raise exception 'Admission not found in your hospital.' using errcode = '42501';
  end if;

  select
    coalesce(sum(amount_paise) filter (where event_type in ('CHARGE', 'REVERSAL', 'ADJUSTMENT')), 0),
    coalesce(sum(amount_paise) filter (where event_type in ('DEPOSIT', 'REFUND')), 0)
  into v_net_bill, v_deposit_balance
  from public.billing_events
  where admission_id = p_admission_id;

  v_unused_deposit := greatest(v_deposit_balance - v_net_bill, 0);

  if p_amount_paise > v_unused_deposit then
    raise exception 'Refund (% paise) exceeds available unused deposit (% paise).',
      p_amount_paise, v_unused_deposit;
  end if;

  insert into public.billing_events (
    hospital_id, admission_id, department_id, event_type, reference_id,
    idempotency_key, service_name, category, description, quantity,
    unit_price_paise, amount_paise, reason, created_by
  ) values (
    v_actor.hospital_id, p_admission_id, v_adm.department_id, 'REFUND', public.generate_reference_id('RFD'),
    p_idempotency_key, 'Deposit Refund', 'Refund', 'Advance deposit refund issued to patient', 1,
    p_amount_paise, -p_amount_paise, trim(p_reason), v_actor.id
  )
  returning * into v_created;

  insert into public.audit_events (hospital_id, actor_id, action, entity_type, entity_id, previous_state, new_state, reason)
  values (
    v_actor.hospital_id, v_actor.id, 'DEPOSIT_REFUNDED', 'billing_event', v_created.id,
    jsonb_build_object('unused_deposit_before_paise', v_unused_deposit),
    jsonb_build_object('reference_id', v_created.reference_id, 'amount_paise', -p_amount_paise),
    trim(p_reason)
  );

  return v_created;
end;
$$;

-- -----------------------------------------------------------------------------
-- TABLE & FUNCTION PRIVILEGES FOR authenticated ROLE
-- -----------------------------------------------------------------------------
grant usage on schema public to authenticated;

grant select, insert, update on public.hospitals to authenticated;
grant select, insert, update, delete on public.departments to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update on public.patients to authenticated;
grant select, insert, update, delete on public.admissions to authenticated;
grant select, insert, update, delete on public.services to authenticated;
grant select, insert on public.service_price_history to authenticated;
grant select, insert, update on public.procedure_estimates to authenticated;
grant select on public.procedure_acknowledgements to authenticated;
grant select on public.emergency_overrides to authenticated;
grant select on public.billing_events to authenticated;
grant select, insert, update on public.billing_queries to authenticated;
grant select, insert on public.billing_query_messages to authenticated;
grant select, insert, update, delete on public.financial_thresholds to authenticated;
grant select on public.audit_events to authenticated;
grant select on public.qr_access_tokens to authenticated;

revoke update, delete on public.billing_events from authenticated, anon, public;
revoke update, delete on public.audit_events from authenticated, anon, public;
revoke update, delete on public.service_price_history from authenticated, anon, public;
revoke all on public.simulated_otps from authenticated, anon, public;
