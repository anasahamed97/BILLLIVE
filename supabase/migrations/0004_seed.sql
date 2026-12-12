-- =============================================================================
-- BillLive — 0004_seed.sql
-- Synthetic Demo Data ONLY — Fictional Hospital & Patients
-- Safe to run after creating auth users via scripts/seed-demo.mjs
-- =============================================================================

-- Fixed UUIDs for repeatable demo setup
insert into public.hospitals (id, name, address, is_demo, approval_threshold_paise)
values (
  '11111111-1111-1111-1111-111111111111',
  'Sahyadri Care Hospital (DEMO)',
  '14 Baner Health Corridor, Pune, Maharashtra 411045',
  true,
  500000 -- ₹5,000.00 requires patient cost acknowledgement or emergency override
)
on conflict (id) do nothing;

-- Three Departments
insert into public.departments (id, hospital_id, name, code)
values
  ('22222222-2222-2222-2222-222222222201', '11111111-1111-1111-1111-111111111111', 'Diagnostics', 'DIAG'),
  ('22222222-2222-2222-2222-222222222202', '11111111-1111-1111-1111-111111111111', 'Cardiology', 'CARD'),
  ('22222222-2222-2222-2222-222222222203', '11111111-1111-1111-1111-111111111111', 'General Medicine', 'GMED')
on conflict (id) do nothing;

-- Service Catalogue (ALL prices in integer PAISE)
insert into public.services (
  id, hospital_id, department_id, code, service_name, description, category, current_price_paise, requires_approval
)
values
  -- Diagnostics
  ('33333333-3333-3333-3333-333333333301', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', 'DIAG-CBC', 'Complete Blood Count (CBC)', 'Automated hematology panel with differential', 'Laboratory', 45000, false),
  ('33333333-3333-3333-3333-333333333302', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', 'DIAG-COMP', 'Comprehensive Metabolic Panel', 'Blood chemistry panel including renal & liver markers', 'Laboratory', 150000, false),
  ('33333333-3333-3333-3333-333333333303', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', 'DIAG-XRAY', 'Chest X-Ray (PA View)', 'Digital radiography with radiologist report', 'Imaging', 85000, false),
  ('33333333-3333-3333-3333-333333333304', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', 'DIAG-MRI', 'MRI Brain (Contrast)', 'High-resolution 3T MRI with contrast study', 'Imaging', 950000, true),

  -- Cardiology
  ('33333333-3333-3333-3333-333333333305', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', 'CARD-ECG', '12-Lead ECG', 'Resting electrocardiogram with cardiologist review', 'Diagnostics', 60000, false),
  ('33333333-3333-3333-3333-333333333306', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', 'CARD-ECHO', '2D Echocardiography', 'Transthoracic Doppler echo study', 'Diagnostics', 320000, false),
  ('33333333-3333-3333-3333-333333333307', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', 'CARD-ANGIO', 'Diagnostic Coronary Angiography', 'Catheter-based coronary vessel imaging (non-emergency)', 'Procedure', 1850000, true),

  -- General Medicine
  ('33333333-3333-3333-3333-333333333308', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', 'GMED-WARD', 'General Ward Bed (Per Day)', 'Daily inpatient bed, nursing & basic monitoring', 'Room & Care', 250000, false),
  ('33333333-3333-3333-3333-333333333309', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', 'GMED-CONS', 'Inpatient Specialist Consultation', 'Daily attending physician bedside consultation', 'Consultation', 120000, false),
  ('33333333-3333-3333-3333-333333333310', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', 'GMED-IV', 'IV Infusion & Consumables Kit', 'Standard sterile cannula, drip set & administration', 'Pharmacy & Supplies', 75000, false)
on conflict (id) do nothing;

-- Initial price history snapshot
insert into public.service_price_history (hospital_id, service_id, price_paise, reason)
select hospital_id, id, current_price_paise, 'Initial demo catalogue price'
from public.services
where hospital_id = '11111111-1111-1111-1111-111111111111'
and not exists (
  select 1 from public.service_price_history h where h.service_id = services.id
);

-- NOTE: Patients, profiles, admissions, billing_events, queries, and procedure estimates
-- referencing real auth.users IDs are created idempotently by `scripts/seed-demo.mjs`
-- using the Supabase Admin API so that every demo user has a REAL Supabase Auth login.
