-- =============================================================================
-- BillLive — supabase/tests/rls_verification.sql
-- Single-statement verification query (works in Supabase SQL Editor & poolers).
-- Checks:
--   1. Whether billing_events has rows for UPDATE/DELETE immutability testing
--   2. Immutability trigger trg_billing_events_immutable installed
--   3. Single-reversal partial unique index installed
--   4. RLS enabled on all core tables
--   5. Integer-only monetary columns in billing_events
--   6. Self-escalation prevention trigger installed on profiles
-- =============================================================================

with checks(test_no, test_name, status, detail) as (
  select
    1,
    'Immutability trigger on billing_events',
    case when exists (
      select 1 from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'billing_events'
        and t.tgname = 'trg_billing_events_immutable'
        and not t.tgisinternal
    ) then 'PASS' else 'FAIL' end,
    'Blocks UPDATE and DELETE for all app roles (SQLSTATE 42501)'

  union all

  select
    2,
    'Role self-escalation trigger on profiles',
    case when exists (
      select 1 from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'profiles'
        and t.tgname = 'trg_profiles_no_self_escalation'
        and not t.tgisinternal
    ) then 'PASS' else 'FAIL' end,
    'Prevents non-admin users from changing their own role/hospital/department'

  union all

  select
    3,
    'Single-reversal partial unique index',
    case when exists (
      select 1 from pg_indexes
      where schemaname = 'public'
        and tablename = 'billing_events'
        and indexname = 'idx_billing_events_single_reversal'
    ) then 'PASS' else 'FAIL' end,
    'idx_billing_events_single_reversal ensures one charge can be reversed only once'

  union all

  select
    4,
    'Idempotency unique index on billing_events',
    case when exists (
      select 1 from pg_constraint con
      join pg_class c on c.oid = con.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'billing_events'
        and con.contype = 'u'
        and pg_get_constraintdef(con.oid) like '%idempotency_key%'
    ) then 'PASS' else 'FAIL' end,
    'Prevents duplicate charge posting from double clicks'

  union all

  select
    10 + row_number() over (order by tbl)::int,
    'RLS enabled on public.' || tbl,
    case when coalesce(c.relrowsecurity, false) then 'PASS' else 'FAIL' end,
    case when coalesce(c.relrowsecurity, false) then 'relrowsecurity = true' else 'RLS is NOT enabled!' end
  from unnest(array[
    'billing_events',
    'patients',
    'admissions',
    'billing_queries',
    'procedure_estimates',
    'audit_events',
    'qr_access_tokens',
    'simulated_otps'
  ]) as tbl
  left join pg_namespace n on n.nspname = 'public'
  left join pg_class c on c.relnamespace = n.oid and c.relname = tbl

  union all

  select
    50,
    'Integer-only monetary columns in billing_events',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    'Found ' || count(*) || ' non-integer (float/numeric/decimal) columns'
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'billing_events'
    and data_type in ('real', 'double precision', 'numeric', 'decimal')

  union all

  select
    60,
    'billing_events row count (info)',
    case when count(*) > 0 then 'PASS' else 'INFO' end,
    count(*) || ' row(s) present (run scripts/seed-demo.mjs to seed demo rows)'
  from public.billing_events
)
select test_no, test_name, status, detail
from checks
order by test_no;
