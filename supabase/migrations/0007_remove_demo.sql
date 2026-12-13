-- =============================================================================
-- BillLive — 0007_remove_demo.sql
-- Removes simulated OTP objects and sets is_demo defaults to false
-- =============================================================================

drop function if exists public.request_simulated_otp(text, text, timestamptz);
drop function if exists public.consume_simulated_otp(text, text);
drop table if exists public.simulated_otps cascade;

alter table public.hospitals alter column is_demo set default false;
alter table public.patients alter column is_demo set default false;
