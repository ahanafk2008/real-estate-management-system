-- =============================================================================
-- demo_seed.sql — comprehensive, fully synthetic DEMO dataset for manual
-- end-to-end testing of REMS. CLEARLY FAKE records only. Never run in
-- production.
--
-- Design rules:
--   * Every financial state is produced through the canonical SECURITY DEFINER
--     RPCs (create_bmr, link_plot_to_bmr, record_payment, bounce_cheque,
--     cancel_payment, refund_payment, transfer_ownership, early_settlement,
--     cancel_settlement, create_registration_charge, void_registration_charge,
--     cancel_bmr, remove_*). paid_amount / booking_money_received caches are
--     NEVER hand-written.
--   * All allocation plans total EXACTLY the payment amount.
--   * Refunds reference ACTIVE allocations that sum EXACTLY to the refund.
--   * Installments are either fully paid or unpaid (no partial installments).
--   * Repeatable: single transaction; if DEMO data already exists the whole
--     seed is skipped (raise notice + return). No existing development data
--     (e.g. the 'Fake Alpha' seed) is touched.
--   * DEMO records are identifiable: project names start with 'DEMO ' and
--     customer NIDs start with 'DEMO-'.
--
-- Companion files: demo_cleanup.sql (removes ONLY DEMO data),
-- demo_verify.sql  (financial consistency audit).
-- =============================================================================

-- Safety gate (same contract as seed.sql / migration 00027).
do $$
begin
  if coalesce(current_setting('app.environment', true), 'production') <> 'development' then
    raise exception 'demo seed blocked: app.environment is not ''development'' (current=%)', current_setting('app.environment', true);
  end if;
end $$;

begin;

-- Bind the session to the seeded admin profile so auth.uid() is authoritative
-- inside the financial RPCs (same mechanism as seed.sql).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

do $demo_seed$
declare
  v_admin  uuid := '00000000-0000-0000-0000-000000000001';
  v_admin2 uuid := '00000000-0000-0000-0000-000000000002'; -- staff: approver-side references only

  -- fixed synthetic ids (DEMO universe)
  v_p1 uuid := '00000000-0000-4000-8000-de0000000001'; -- DEMO Green Valley Phase 1
  v_p2 uuid := '00000000-0000-4000-8000-de0000000002'; -- DEMO Green Valley Phase 2
  v_p3 uuid := '00000000-0000-4000-8000-de0000000003'; -- DEMO Riverside Extension
  v_p4 uuid := '00000000-0000-4000-8000-de0000000004'; -- DEMO Lakeside Homes
  v_p5 uuid := '00000000-0000-4000-8000-de0000000005'; -- DEMO Metro Heights

  -- properties (26): fixed ids de0000000101..de0000000126
  v_prop101 uuid := '00000000-0000-4000-8000-de0000000101';
  v_prop102 uuid := '00000000-0000-4000-8000-de0000000102';
  v_prop103 uuid := '00000000-0000-4000-8000-de0000000103';
  v_prop104 uuid := '00000000-0000-4000-8000-de0000000104';
  v_prop105 uuid := '00000000-0000-4000-8000-de0000000105';
  v_prop106 uuid := '00000000-0000-4000-8000-de0000000106';
  v_prop107 uuid := '00000000-0000-4000-8000-de0000000107';
  v_prop108 uuid := '00000000-0000-4000-8000-de0000000108';
  v_prop201 uuid := '00000000-0000-4000-8000-de0000000201';
  v_prop202 uuid := '00000000-0000-4000-8000-de0000000202';
  v_prop203 uuid := '00000000-0000-4000-8000-de0000000203';
  v_prop204 uuid := '00000000-0000-4000-8000-de0000000204';
  v_prop205 uuid := '00000000-0000-4000-8000-de0000000205';
  v_prop206 uuid := '00000000-0000-4000-8000-de0000000206';
  v_prop301 uuid := '00000000-0000-4000-8000-de0000000301';
  v_prop302 uuid := '00000000-0000-4000-8000-de0000000302';
  v_prop303 uuid := '00000000-0000-4000-8000-de0000000303';
  v_prop304 uuid := '00000000-0000-4000-8000-de0000000304';
  v_prop401 uuid := '00000000-0000-4000-8000-de0000000401';
  v_prop402 uuid := '00000000-0000-4000-8000-de0000000402';
  v_prop403 uuid := '00000000-0000-4000-8000-de0000000403';
  v_prop404 uuid := '00000000-0000-4000-8000-de0000000404';
  v_prop501 uuid := '00000000-0000-4000-8000-de0000000501';
  v_prop502 uuid := '00000000-0000-4000-8000-de0000000502';
  v_prop503 uuid := '00000000-0000-4000-8000-de0000000503';
  v_prop504 uuid := '00000000-0000-4000-8000-de0000000504';

  -- customers (10): de0000000201..de0000000210
  v_c01 uuid := '00000000-0000-4000-8000-de0000000201';
  v_c02 uuid := '00000000-0000-4000-8000-de0000000202';
  v_c03 uuid := '00000000-0000-4000-8000-de0000000203';
  v_c04 uuid := '00000000-0000-4000-8000-de0000000204';
  v_c05 uuid := '00000000-0000-4000-8000-de0000000205';
  v_c06 uuid := '00000000-0000-4000-8000-de0000000206';
  v_c07 uuid := '00000000-0000-4000-8000-de0000000207';
  v_c08 uuid := '00000000-0000-4000-8000-de0000000208';
  v_c09 uuid := '00000000-0000-4000-8000-de0000000209';
  v_c10 uuid := '00000000-0000-4000-8000-de0000000210';

  -- BMRs (ids assigned by create_bmr)
  v_bmr_a uuid; v_bmr_b uuid; v_bmr_c uuid; v_bmr_d uuid; v_bmr_e uuid;
  v_bmr_f uuid; v_bmr_g uuid; v_bmr_h uuid; v_bmr_i uuid;

  -- bmr_properties links
  v_bp_a101 uuid; v_bp_a102 uuid; v_bp_b103 uuid; v_bp_c201 uuid;
  v_bp_d301 uuid; v_bp_d302 uuid; v_bp_d303 uuid; v_bp_e202 uuid;
  v_bp_f304 uuid; v_bp_g401 uuid; v_bp_h402 uuid; v_bp_i501 uuid;

  -- charges / payments / plan scratch
  v_dc_id uuid;
  v_rc_id uuid;
  v_pay uuid;
  v_plan jsonb;
  v_rem numeric(14, 2);
  r record;
begin
  -- ---------------------------------------------------------------------------
  -- Repeatability guard: skip everything when the DEMO universe already exists.
  -- ---------------------------------------------------------------------------
  if exists (select 1 from public.projects where name like 'DEMO %') then
    raise notice 'demo_seed: DEMO data already present; nothing to do.';
    return;
  end if;

  -- Make sure the admin/staff profiles exist (idempotent, mirrors seed.sql).
  insert into public.profiles (id, full_name, role, phone, is_active)
  values
    ('00000000-0000-0000-0000-000000000001', 'Dev Admin', 'ADMIN', '01700000001', true),
    ('00000000-0000-0000-0000-000000000002', 'Dev Staff', 'STAFF', '01700000002', true)
  on conflict (id) do update set
    full_name = excluded.full_name,
    role      = excluded.role,
    phone     = excluded.phone,
    is_active = excluded.is_active;

  -- ===========================================================================
  -- 1. PROJECTS (5)
  -- ===========================================================================
  insert into public.projects (id, name, location, status, owner_id) values
    (v_p1, 'DEMO Green Valley Phase 1', 'DEMO Purbachal, Dhaka', 'ACTIVE', v_admin),
    (v_p2, 'DEMO Green Valley Phase 2', 'DEMO Purbachal, Dhaka', 'ACTIVE', v_admin),
    (v_p3, 'DEMO Riverside Extension',  'DEMO Keraniganj, Dhaka', 'ACTIVE', v_admin),
    (v_p4, 'DEMO Lakeside Homes',       'DEMO Savar, Dhaka',      'ACTIVE', v_admin),
    (v_p5, 'DEMO Metro Heights',        'DEMO Uttara, Dhaka',     'ACTIVE', v_admin);

  -- ===========================================================================
  -- 2. PROPERTIES (26 plots) — all start AVAILABLE
  -- ===========================================================================
  insert into public.properties (id, project_id, plot_number, size, size_unit, price, status, owner_id, notes) values
    (v_prop101, v_p1, 'DEMO-101', 3.50, 'Katha', 650000.00, 'AVAILABLE', v_admin, 'DEMO corner plot'),
    (v_prop102, v_p1, 'DEMO-102', 3.00, 'Katha', 560000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop103, v_p1, 'DEMO-103', 3.00, 'Katha', 550000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop104, v_p1, 'DEMO-104', 4.00, 'Katha', 720000.00, 'AVAILABLE', v_admin, 'DEMO park-facing plot'),
    (v_prop105, v_p1, 'DEMO-105', 5.00, 'Katha', 900000.00, 'AVAILABLE', v_admin, 'DEMO lake-facing plot'),
    (v_prop106, v_p1, 'DEMO-106', 3.50, 'Katha', 640000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop107, v_p1, 'DEMO-107', 3.00, 'Katha', 545000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop108, v_p1, 'DEMO-108', 4.50, 'Katha', 815000.00, 'AVAILABLE', v_admin, 'DEMO plot');

  insert into public.properties (id, project_id, plot_number, size, size_unit, price, status, owner_id, notes) values
    (v_prop201, v_p2, 'DEMO-201', 2.50, 'Katha', 450000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop202, v_p2, 'DEMO-202', 3.00, 'Katha', 540000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop203, v_p2, 'DEMO-203', 3.50, 'Katha', 630000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop204, v_p2, 'DEMO-204', 3.00, 'Katha', 540000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop205, v_p2, 'DEMO-205', 4.00, 'Katha', 715000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop206, v_p2, 'DEMO-206', 2.50, 'Katha', 445000.00, 'AVAILABLE', v_admin, 'DEMO plot');

  insert into public.properties (id, project_id, plot_number, size, size_unit, price, status, owner_id, notes) values
    (v_prop301, v_p3, 'DEMO-301', 4.00, 'Katha', 600000.00, 'AVAILABLE', v_admin, 'DEMO riverside plot'),
    (v_prop302, v_p3, 'DEMO-302', 3.50, 'Katha', 525000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop303, v_p3, 'DEMO-303', 3.00, 'Katha', 450000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop304, v_p3, 'DEMO-304', 3.50, 'Katha', 520000.00, 'AVAILABLE', v_admin, 'DEMO plot');

  insert into public.properties (id, project_id, plot_number, size, size_unit, price, status, owner_id, notes) values
    (v_prop401, v_p4, 'DEMO-401', 2.50, 'Katha', 350000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop402, v_p4, 'DEMO-402', 4.00, 'Katha', 560000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop403, v_p4, 'DEMO-403', 3.00, 'Katha', 420000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop404, v_p4, 'DEMO-404', 3.50, 'Katha', 490000.00, 'AVAILABLE', v_admin, 'DEMO plot');

  insert into public.properties (id, project_id, plot_number, size, size_unit, price, status, owner_id, notes) values
    (v_prop501, v_p5, 'DEMO-501', 3.00, 'Katha', 480000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop502, v_p5, 'DEMO-502', 3.50, 'Katha', 560000.00, 'AVAILABLE', v_admin, 'DEMO plot'),
    (v_prop503, v_p5, 'DEMO-503', 2.50, 'Katha', 400000.00, 'AVAILABLE', v_admin, 'DEMO plot (trash-test candidate)'),
    (v_prop504, v_p5, 'DEMO-504', 4.00, 'Katha', 640000.00, 'AVAILABLE', v_admin, 'DEMO plot');

  -- ===========================================================================
  -- 3. CUSTOMERS (10), phone numbers, nominees
  -- ===========================================================================
  insert into public.customers
    (id, full_name, father_name, mother_name, date_of_birth, phone, alternate_phone,
     email, nid, address, profession, status, owner_id)
  values
    (v_c01, 'Rezaul Karim',   'Abdul Karim',    'Rahima Begum',   '1975-03-12', '01711000001', '01811000001', 'rezaul.demo@example.test',  'DEMO-NID-1001', '12/A DEMO Road, Dhanmondi, Dhaka', 'Businessman',           'ACTIVE', v_admin),
    (v_c02, 'Nasima Akter',   'Mofiz Uddin',    'Salma Khatun',   '1982-07-30', '01711000002', null,          'nasima.demo@example.test',  'DEMO-NID-1002', '34 DEMO Lane, Mirpur, Dhaka',      'Teacher',               'ACTIVE', v_admin),
    (v_c03, 'Jamal Uddin',    'Kamal Uddin',    'Ayesha Begum',   '1968-11-05', '01711000003', '01911000003', 'jamal.demo@example.test',   'DEMO-NID-1003', '7 DEMO Street, Old Dhaka',         'Retired Govt. Officer', 'ACTIVE', v_admin),
    (v_c04, 'Farhana Rahman', 'Mizanur Rahman', 'Nurjahan Begum', '1990-01-22', '01711000004', null,          'farhana.demo@example.test', 'DEMO-NID-1004', '56 DEMO Avenue, Banani, Dhaka',    'Doctor',                'ACTIVE', v_admin),
    (v_c05, 'Mahmud Hasan',   'Delwar Hasan',   'Rashida Begum',  '1985-09-18', '01711000005', '01611000005', 'mahmud.demo@example.test',  'DEMO-NID-1005', '9 DEMO Road, Uttara, Dhaka',       'Engineer',              'ACTIVE', v_admin),
    (v_c06, 'Salma Begum',    'Nazrul Islam',   'Jahanara Begum', '1979-05-08', '01711000006', null,          'salma.demo@example.test',   'DEMO-NID-1006', '23 DEMO Road, Mohammadpur, Dhaka', 'Homemaker',             'ACTIVE', v_admin),
    (v_c07, 'Tanvir Ahmed',   'Shafiq Ahmed',   'Ruma Akter',     '1988-12-01', '01711000007', '01511000007', 'tanvir.demo@example.test',  'DEMO-NID-1007', '88 DEMO Road, Gulshan, Dhaka',     'Software Engineer',     'ACTIVE', v_admin),
    (v_c08, 'Shirin Sultana', 'Anwar Hossain',  'Momtaz Begum',   '1993-04-14', '01711000008', null,          'shirin.demo@example.test',  'DEMO-NID-1008', '5 DEMO Lane, Khilgaon, Dhaka',     'Banker',                'ACTIVE', v_admin),
    (v_c09, 'Abdul Malek',    'Hashem Malek',   'Sufia Begum',    '1972-08-25', '01711000009', '01911000009', 'malek.demo@example.test',   'DEMO-NID-1009', '41 DEMO Road, Jatrabari, Dhaka',   'Trader',                'ACTIVE', v_admin),
    (v_c10, 'Rohima Khatun',  'Samsul Haque',   'Laila Arjuman',  '1980-02-09', '01711000010', null,          'rohima.demo@example.test',  'DEMO-NID-1010', '18 DEMO Road, Savar, Dhaka',       'Nurse',                 'ACTIVE', v_admin);

  -- extra phone numbers (multiple numbers per customer)
  insert into public.customer_phone_numbers (customer_id, phone_number, label, is_primary) values
    (v_c01, '01711000001', 'Personal',   true),
    (v_c01, '01811000001', 'Office',     false),
    (v_c01, '01815000001', 'Emergency',  false),
    (v_c02, '01711000002', 'Personal',   true),
    (v_c03, '01711000003', 'Personal',   true),
    (v_c03, '01911000003', 'Alternate',  false),
    (v_c04, '01711000004', 'Personal',   true),
    (v_c05, '01711000005', 'Personal',   true),
    (v_c05, '01611000005', 'Office',     false),
    (v_c06, '01711000006', 'Personal',   true),
    (v_c07, '01711000007', 'Personal',   true),
    (v_c07, '01511000007', 'Alternate',  false),
    (v_c08, '01711000008', 'Personal',   true),
    (v_c09, '01711000009', 'Personal',   true),
    (v_c09, '01911000009', 'Warehouse',  false),
    (v_c10, '01711000010', 'Personal',   true);

  -- nominees (optional; at most one current per customer)
  insert into public.nominees (customer_id, full_name, relation, nid, date_of_birth, phone, address) values
    (v_c01, 'Sharmin Karim', 'Wife',     'DEMO-NID-2001', '1980-06-15', '01712000001', '12/A DEMO Road, Dhanmondi, Dhaka'),
    (v_c02, 'Imran Hossain', 'Son',      'DEMO-NID-2002', '2007-02-20', null,          '34 DEMO Lane, Mirpur, Dhaka'),
    (v_c04, 'Ayaan Rahman',  'Son',      'DEMO-NID-2004', '2015-10-11', null,          '56 DEMO Avenue, Banani, Dhaka'),
    (v_c05, 'Nusrat Hasan',  'Daughter', 'DEMO-NID-2005', '2012-03-03', null,          '9 DEMO Road, Uttara, Dhaka'),
    (v_c07, 'Ruma Akter',    'Mother',   'DEMO-NID-2007', '1960-09-30', '01712000007', '88 DEMO Road, Gulshan, Dhaka'),
    (v_c10, 'Samsul Haque',  'Husband',  'DEMO-NID-2010', '1974-12-19', '01712000010', '18 DEMO Road, Savar, Dhaka');

  -- ===========================================================================
  -- 4. BMR ACCOUNTS (9) — created ONLY via create_bmr (generates the shared
  --    50-installment schedule + initial ownership period + audit row).
  -- ===========================================================================
  v_bmr_a := public.create_bmr(v_c01, v_p1, 3000.00, v_admin); -- A: 2 plots, mixed progress
  v_bmr_b := public.create_bmr(v_c02, v_p1, 2800.00, v_admin); -- B: unpaid, cancellation test
  v_bmr_c := public.create_bmr(v_c03, v_p2, 2500.00, v_admin); -- C: refunds/bounced cheque
  v_bmr_d := public.create_bmr(v_c04, v_p3, 4000.00, v_admin); -- D: 3 plots, reg charges
  v_bmr_e := public.create_bmr(v_c01, v_p2, 5000.00, v_admin); -- E: (same customer, 2nd BMR) settlement
  v_bmr_f := public.create_bmr(v_c05, v_p3, 3000.00, v_admin); -- F: settlement + cancellation
  v_bmr_g := public.create_bmr(v_c06, v_p4, 2600.00, v_admin); -- G: ownership transfer
  v_bmr_h := public.create_bmr(v_c08, v_p4, 3200.00, v_admin); -- H: registration-charge showcase
  v_bmr_i := public.create_bmr(v_c09, v_p5, 3000.00, v_admin); -- I: cancelled-payment scenario

  -- ===========================================================================
  -- 5. BMR <-> PROPERTY LINKS (12) — via link_plot_to_bmr (plots become BOOKED)
  --    Includes: one BMR with 2 plots (A), one BMR with 3 plots (D).
  -- ===========================================================================
  v_bp_a101 := public.link_plot_to_bmr(v_bmr_a, v_prop101, current_date - 95, 60000.00, v_admin);
  v_bp_a102 := public.link_plot_to_bmr(v_bmr_a, v_prop102, current_date - 95, 50000.00, v_admin);
  v_bp_b103 := public.link_plot_to_bmr(v_bmr_b, v_prop103, current_date - 90, 50000.00, v_admin);
  v_bp_c201 := public.link_plot_to_bmr(v_bmr_c, v_prop201, current_date - 92, 45000.00, v_admin);
  v_bp_d301 := public.link_plot_to_bmr(v_bmr_d, v_prop301, current_date - 120, 50000.00, v_admin);
  v_bp_d302 := public.link_plot_to_bmr(v_bmr_d, v_prop302, current_date - 120, 45000.00, v_admin);
  v_bp_d303 := public.link_plot_to_bmr(v_bmr_d, v_prop303, current_date - 120, 40000.00, v_admin);
  v_bp_e202 := public.link_plot_to_bmr(v_bmr_e, v_prop202, current_date - 200, 40000.00, v_admin);
  v_bp_f304 := public.link_plot_to_bmr(v_bmr_f, v_prop304, current_date - 150, 45000.00, v_admin);
  v_bp_g401 := public.link_plot_to_bmr(v_bmr_g, v_prop401, current_date - 60, 35000.00, v_admin);
  v_bp_h402 := public.link_plot_to_bmr(v_bmr_h, v_prop402, current_date - 70, 55000.00, v_admin);
  v_bp_i501 := public.link_plot_to_bmr(v_bmr_i, v_prop501, current_date - 50, 48000.00, v_admin);

  -- ===========================================================================
  -- 6. DEVELOPMENT CHARGES (direct insert is the canonical create path; the
  --    paid_amount cache stays 0 and is ONLY ever moved by allocations).
  --    Coverage: UNPAID / PARTIALLY_PAID / PAID / CANCELLED (B via cancel_bmr).
  -- ===========================================================================
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_a, v_bp_a101, 'Road Development', 25000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_a, null, 'WASA Connection', 15000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_a, null, 'Electricity Connection', 12000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_a, null, 'Drainage', 8000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_b, null, 'Boundary Development', 10000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_c, null, 'WASA Connection', 10000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_e, null, 'Utility Connection', 20000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_i, null, 'Utility Connection', 9000.00, 0, 'ACTIVE');

  -- ===========================================================================
  -- 7. REGISTRATION CHARGES — via create_registration_charge RPC.
  --    Coverage: UNPAID / PARTIALLY_PAID / PAID / voided (CANCELLED), multiple
  --    charges per BMR, different types/dates, an ADJUSTMENT_DISCOUNT.
  -- ===========================================================================
  perform public.create_registration_charge(v_bmr_a, 'REGISTRATION_FEE', 'DEMO registration fee', 10000.00, current_date + 30, v_admin);
  perform public.create_registration_charge(v_bmr_a, 'STAMP_DUTY', 'DEMO stamp duty', 6000.00, current_date + 30, v_admin);
  perform public.create_registration_charge(v_bmr_c, 'LOCAL_GOVERNMENT_TAX', 'DEMO local government tax', 2500.00, current_date + 20, v_admin);
  perform public.create_registration_charge(v_bmr_d, 'REGISTRATION_FEE', 'DEMO registration fee', 12000.00, current_date + 45, v_admin);
  perform public.create_registration_charge(v_bmr_d, 'MUTATION_NAMJARI', 'DEMO mutation (namjari)', 3500.00, current_date + 45, v_admin);
  perform public.create_registration_charge(v_bmr_d, 'ADJUSTMENT_DISCOUNT', 'DEMO loyalty discount', 2500.00, null, v_admin);
  perform public.create_registration_charge(v_bmr_e, 'REGISTRATION_FEE', 'DEMO registration fee', 8000.00, current_date - 5, v_admin);
  perform public.create_registration_charge(v_bmr_f, 'DOCUMENT_DEED', 'DEMO deed documentation', 3000.00, current_date - 5, v_admin);
  perform public.create_registration_charge(v_bmr_h, 'REGISTRATION_FEE', 'DEMO registration fee', 15000.00, current_date + 60, v_admin);
  perform public.create_registration_charge(v_bmr_h, 'STAMP_DUTY', 'DEMO stamp duty', 8000.00, current_date + 60, v_admin);
  perform public.create_registration_charge(v_bmr_h, 'VAT_TAX', 'DEMO VAT', 4000.00, current_date + 60, v_admin);
  perform public.create_registration_charge(v_bmr_h, 'DOCUMENT_DEED', 'DEMO duplicate deed copy (created in error)', 2000.00, null, v_admin);

  -- ===========================================================================
  -- 8. PAYMENTS — ALL through record_payment. Every plan totals EXACTLY the
  --    payment amount. Caches are maintained by the allocation triggers.
  -- ===========================================================================
  -- --------------------------------------------------------------------------
  -- BMR A: booking across two plots + installments 1-5 + dev + reg payments.
  -- --------------------------------------------------------------------------
  -- PA1: 50000 cash split across two plots (multi-plot booking payment)
  perform public.record_payment(
    v_bmr_a, 50000.00, current_date - 95, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_a101, 'amount', 30000.00, 'bmr_property_id', v_bp_a101),
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_a102, 'amount', 20000.00, 'bmr_property_id', v_bp_a102)
    ),
    v_admin, p_receipt_number => 'DEMO-RCP-0001',
    p_notes => 'DEMO booking money for plots DEMO-101/102'
  );

  -- PA2: installments 1-5 (plan built from the generated schedule)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_a and installment_no between 1 and 5
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_a, 15000.00, current_date - 80, 'CASH', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0002', p_notes => 'DEMO installments 1-5'
  );

  -- PA3: Road Development paid in full (BANK)
  select id into v_dc_id from public.development_charges
   where bmr_id = v_bmr_a and label = 'Road Development';
  perform public.record_payment(
    v_bmr_a, 25000.00, current_date - 70, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 25000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0003', p_transaction_reference => 'DEMO-BANK-0003',
    p_notes => 'DEMO road development charge in full'
  );

  -- PA4: WASA Connection partial payment (MOBILE_BANKING)
  select id into v_dc_id from public.development_charges
   where bmr_id = v_bmr_a and label = 'WASA Connection';
  perform public.record_payment(
    v_bmr_a, 5000.00, current_date - 55, 'MOBILE_BANKING',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 5000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0004',
    p_mobile_banking_provider => 'bKash', p_transaction_reference => 'DEMO-TXN-0004',
    p_notes => 'DEMO WASA connection partial payment 1'
  );

  -- PA5: registration fee paid in full (CHEQUE)
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_a and charge_type = 'REGISTRATION_FEE';
  perform public.record_payment(
    v_bmr_a, 10000.00, current_date - 40, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 10000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0005',
    p_cheque_number => 'CHQ-DEMO-0005', p_cheque_date => current_date - 42, p_bank_name => 'City Bank PLC',
    p_notes => 'DEMO registration fee by cheque'
  );

  -- PA6: WASA Connection second partial payment (CASH)
  select id into v_dc_id from public.development_charges
   where bmr_id = v_bmr_a and label = 'WASA Connection';
  perform public.record_payment(
    v_bmr_a, 2500.00, current_date - 20, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 2500.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0006',
    p_notes => 'DEMO WASA connection partial payment 2'
  );

  -- --------------------------------------------------------------------------
  -- BMR C: mixed booking+installment payment, dev payment, mobile-banking
  -- installments, then a bounced cheque, then two refunds.
  -- --------------------------------------------------------------------------
  -- PC1: mixed allocation (BOOKING 6000 + INSTALLMENT 1 = 8500)
  select id into r.id from public.installments where bmr_id = v_bmr_c and installment_no = 1;
  perform public.record_payment(
    v_bmr_c, 8500.00, current_date - 90, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_c201, 'amount', 6000.00, 'bmr_property_id', v_bp_c201),
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 2500.00, 'bmr_property_id', null)
    ),
    v_admin, p_receipt_number => 'DEMO-RCP-0007',
    p_notes => 'DEMO booking top-up + installment 1 (mixed allocation)'
  );

  -- PC2: WASA dev charge partial (CHEQUE)
  select id into v_dc_id from public.development_charges
   where bmr_id = v_bmr_c and label = 'WASA Connection';
  perform public.record_payment(
    v_bmr_c, 5000.00, current_date - 58, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 5000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0008',
    p_cheque_number => 'CHQ-DEMO-0008', p_cheque_date => current_date - 60, p_bank_name => 'BRAC Bank PLC',
    p_notes => 'DEMO WASA partial payment by cheque'
  );

  -- PC3: installments 2-3 by MOBILE_BANKING (fully refunded below)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_c and installment_no between 2 and 3
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 2500.00, 'bmr_property_id', null);
  end loop;
  v_pay := public.record_payment(
    v_bmr_c, 5000.00, current_date - 30, 'MOBILE_BANKING', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0009',
    p_mobile_banking_provider => 'Nagad', p_transaction_reference => 'DEMO-TXN-0009',
    p_notes => 'DEMO installments 2-3 by mobile banking'
  );

  -- PC4: installment 4 by CHEQUE (bounced below)
  select id into r.id from public.installments where bmr_id = v_bmr_c and installment_no = 4;
  v_pay := public.record_payment(
    v_bmr_c, 2500.00, current_date - 25, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 2500.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0010',
    p_cheque_number => 'CHQ-DEMO-0010', p_cheque_date => current_date - 27, p_bank_name => 'Sonali Bank PLC',
    p_notes => 'DEMO installment 4 by cheque (dishonoured)'
  );

  -- PC4 bounced through the canonical workflow (payment -> BOUNCED,
  -- allocations reversed, installment 4 returns to unpaid).
  perform public.bounce_cheque(v_pay, 'DEMO: cheque dishonoured by issuing bank', v_admin);

  -- --------------------------------------------------------------------------
  -- BMR C refunds (both via refund_payment; BMR and source payments ACTIVE,
  -- and the selected ACTIVE allocations sum EXACTLY to the refund amount —
  -- refunds always cover whole allocations).
  -- --------------------------------------------------------------------------
  -- RF1: PARTIAL payment refund — one whole 2500 installment allocation out of
  -- PC3's two allocations (the payment keeps its other allocation ACTIVE).
  v_pay := (select id from public.payments where bmr_id = v_bmr_c and receipt_number = 'DEMO-RCP-0009');
  perform public.refund_payment(
    v_bmr_c, v_pay, 2500.00, current_date - 15, 'CASH',
    'DEMO: partial refund of one installment allocation', v_admin,
    array(
      select a.id from public.payment_allocations a
       where a.payment_id = v_pay and a.allocation_type = 'INSTALLMENT' and a.status = 'ACTIVE'
       order by a.created_at
       limit 1
    ),
    v_admin
  );

  -- RF2: FULL/larger refund — the whole PC1 payment (booking 6000 + installment
  -- 2500 = 8500), reversing both of its allocations.
  v_pay := (select id from public.payments where bmr_id = v_bmr_c and receipt_number = 'DEMO-RCP-0007');
  perform public.refund_payment(
    v_bmr_c, v_pay, 8500.00, current_date - 7, 'BANK',
    'DEMO: duplicate booking payment fully refunded', v_admin,
    array(
      select a.id from public.payment_allocations a
       where a.payment_id = v_pay and a.status = 'ACTIVE'
    ),
    v_admin, p_bank_name => 'City Bank PLC', p_transaction_reference => 'DEMO-REF-0002'
  );

  -- --------------------------------------------------------------------------
  -- BMR D: three-plot booking payment, installments, partial reg-charge pay.
  -- --------------------------------------------------------------------------
  -- PD1: 45000 cash across three plots (multi-plot booking payment)
  perform public.record_payment(
    v_bmr_d, 45000.00, current_date - 120, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_d301, 'amount', 20000.00, 'bmr_property_id', v_bp_d301),
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_d302, 'amount', 15000.00, 'bmr_property_id', v_bp_d302),
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_d303, 'amount', 10000.00, 'bmr_property_id', v_bp_d303)
    ),
    v_admin, p_receipt_number => 'DEMO-RCP-0011',
    p_notes => 'DEMO booking money for plots DEMO-301/302/303'
  );

  -- PD2: installments 1-2 (BANK)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_d and installment_no between 1 and 2
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 4000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_d, 8000.00, current_date - 85, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0012', p_transaction_reference => 'DEMO-BANK-0012',
    p_notes => 'DEMO installments 1-2 by bank transfer'
  );

  -- PD3: REGISTRATION_FEE partial (4000 of 12000) via MOBILE_BANKING
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_d and charge_type = 'REGISTRATION_FEE';
  perform public.record_payment(
    v_bmr_d, 4000.00, current_date - 15, 'MOBILE_BANKING',
    jsonb_build_array(jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 4000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0013',
    p_mobile_banking_provider => 'Rocket', p_transaction_reference => 'DEMO-TXN-0013',
    p_notes => 'DEMO registration fee partial payment'
  );

  -- --------------------------------------------------------------------------
  -- BMR E: full booking + installments 1-40 + dev charge fully paid; the
  -- remaining balance (installments 41-50 + reg fee) is then settled through
  -- early_settlement -> BMR becomes COMPLETED, plot DEMO-202 becomes SOLD.
  -- --------------------------------------------------------------------------
  -- PE1: booking paid in full (BANK)
  perform public.record_payment(
    v_bmr_e, 40000.00, current_date - 200, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_e202, 'amount', 40000.00, 'bmr_property_id', v_bp_e202)),
    v_admin, p_receipt_number => 'DEMO-RCP-0014', p_transaction_reference => 'DEMO-BANK-0014',
    p_notes => 'DEMO booking money in full'
  );

  -- PE2: installments 1-20 (large payment)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_e and installment_no between 1 and 20
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 5000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_e, 100000.00, current_date - 180, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0015', p_transaction_reference => 'DEMO-BANK-0015',
    p_notes => 'DEMO installments 1-20'
  );

  -- PE3: installments 21-40 (large payment)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_e and installment_no between 21 and 40
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 5000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_e, 100000.00, current_date - 150, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0016', p_transaction_reference => 'DEMO-BANK-0016',
    p_notes => 'DEMO installments 21-40'
  );

  -- PE4: Utility Connection dev charge in full (CASH)
  select id into v_dc_id from public.development_charges
   where bmr_id = v_bmr_e and label = 'Utility Connection';
  perform public.record_payment(
    v_bmr_e, 20000.00, current_date - 140, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 20000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0017',
    p_notes => 'DEMO utility connection in full'
  );

  -- PE5: EARLY SETTLEMENT of the exact remaining balance (installments 41-50
  -- + registration fee). early_settlement validates the amount itself.
  select (select coalesce(sum(i.amount - i.paid_amount), 0)
            from public.installments i
           where i.bmr_id = v_bmr_e and i.status = 'ACTIVE')
       + (select coalesce(sum(rc.amount - rc.paid_amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_e and rc.status = 'ACTIVE'
             and rc.charge_type <> 'ADJUSTMENT_DISCOUNT')
    into v_rem;
  perform public.early_settlement(
    v_bmr_e, v_rem, current_date - 10, 'BANK', v_admin,
    'DEMO: early settlement of remaining balance'
  );

  -- --------------------------------------------------------------------------
  -- BMR F: booking + installments 1-5, then an early settlement that is
  -- IMMEDIATELY reversed through cancel_settlement (BMR returns to ACTIVE).
  -- --------------------------------------------------------------------------
  -- PF1: booking paid in full (CASH)
  perform public.record_payment(
    v_bmr_f, 45000.00, current_date - 150, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_f304, 'amount', 45000.00, 'bmr_property_id', v_bp_f304)),
    v_admin, p_receipt_number => 'DEMO-RCP-0018',
    p_notes => 'DEMO booking money in full'
  );

  -- PF2: installments 1-5 (CASH)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_f and installment_no between 1 and 5
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_f, 15000.00, current_date - 120, 'CASH', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0019', p_notes => 'DEMO installments 1-5'
  );

  -- PF3: settle the exact remaining balance (installments 6-50 + deed charge)
  select (select coalesce(sum(i.amount - i.paid_amount), 0)
            from public.installments i
           where i.bmr_id = v_bmr_f and i.status = 'ACTIVE')
       + (select coalesce(sum(rc.amount - rc.paid_amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_f and rc.status = 'ACTIVE'
             and rc.charge_type <> 'ADJUSTMENT_DISCOUNT')
    into v_rem;
  v_pay := public.early_settlement(
    v_bmr_f, v_rem, current_date - 5, 'CASH', v_admin,
    'DEMO: settlement for the reversal test'
  );

  -- PF3 cancelled: canonical settlement-cancellation workflow (reverses the
  -- settlement payment allocations, reopens COMPLETED links, restores the
  -- plots to BOOKED, and returns the BMR to ACTIVE).
  perform public.cancel_settlement(
    v_bmr_f, 'DEMO: settlement cancelled to test the reversal workflow', v_admin, v_pay
  );

  -- --------------------------------------------------------------------------
  -- BMR G: booking + 2 installments, then an OWNERSHIP TRANSFER to c07.
  -- --------------------------------------------------------------------------
  -- PG1: booking partial (CASH)
  perform public.record_payment(
    v_bmr_g, 10000.00, current_date - 60, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_g401, 'amount', 10000.00, 'bmr_property_id', v_bp_g401)),
    v_admin, p_receipt_number => 'DEMO-RCP-0020',
    p_notes => 'DEMO booking money partial'
  );

  -- PG2: installments 1-2 (BANK)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_g and installment_no between 1 and 2
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 2600.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_g, 5200.00, current_date - 35, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0021', p_transaction_reference => 'DEMO-BANK-0021',
    p_notes => 'DEMO installments 1-2'
  );

  -- Ownership transfer: c06 -> c07 (target customer already exists and is
  -- owned by the same admin). Closes the initial ownership period and opens a
  -- new one; the cache trigger updates bmr_accounts.customer_id.
  perform public.transfer_ownership(
    v_bmr_g, v_c07, current_date - 10, v_admin,
    'DEMO: ownership transferred to Tanvir Ahmed'
  );

  -- --------------------------------------------------------------------------
  -- BMR H: booking + installments + a MIXED reg-charge payment, then void the
  -- erroneous unpaid DOCUMENT_DEED charge.
  -- --------------------------------------------------------------------------
  -- PH1: booking partial (CASH)
  perform public.record_payment(
    v_bmr_h, 25000.00, current_date - 70, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_h402, 'amount', 25000.00, 'bmr_property_id', v_bp_h402)),
    v_admin, p_receipt_number => 'DEMO-RCP-0022',
    p_notes => 'DEMO booking money partial'
  );

  -- PH2: installments 1-2 (BANK)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_h and installment_no between 1 and 2
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3200.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_h, 6400.00, current_date - 45, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0023', p_transaction_reference => 'DEMO-BANK-0023',
    p_notes => 'DEMO installments 1-2'
  );

  -- PH3: MIXED registration-charge payment (REGISTRATION_FEE 15000 in full +
  -- STAMP_DUTY 3000 partial = 18000) by cheque.
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_h and charge_type = 'REGISTRATION_FEE';
  v_plan := jsonb_build_array(
    jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 15000.00, 'bmr_property_id', null)
  );
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_h and charge_type = 'STAMP_DUTY';
  v_plan := v_plan || jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 3000.00, 'bmr_property_id', null);
  perform public.record_payment(
    v_bmr_h, 18000.00, current_date - 20, 'CHEQUE', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0024',
    p_cheque_number => 'CHQ-DEMO-0024', p_cheque_date => current_date - 22, p_bank_name => 'Dutch-Bangla Bank PLC',
    p_notes => 'DEMO registration fee in full + stamp duty partial (mixed)'
  );

  -- Void the erroneous, fully-unpaid DOCUMENT_DEED charge (canonical path).
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_h and charge_type = 'DOCUMENT_DEED';
  perform public.void_registration_charge(v_rc_id, 'DEMO: charge created in error', v_admin);

  -- --------------------------------------------------------------------------
  -- BMR I: booking partials, a payment that is later CANCELLED, then proper
  -- installments 1-3 paid.
  -- --------------------------------------------------------------------------
  -- PI1: booking partial (CASH)
  perform public.record_payment(
    v_bmr_i, 12000.00, current_date - 50, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_i501, 'amount', 12000.00, 'bmr_property_id', v_bp_i501)),
    v_admin, p_receipt_number => 'DEMO-RCP-0025',
    p_notes => 'DEMO booking money partial'
  );

  -- PI2: installment 1 by MOBILE_BANKING (cancelled below as a duplicate)
  select id into r.id from public.installments where bmr_id = v_bmr_i and installment_no = 1;
  v_pay := public.record_payment(
    v_bmr_i, 3000.00, current_date - 30, 'MOBILE_BANKING',
    jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0026',
    p_mobile_banking_provider => 'Rocket', p_transaction_reference => 'DEMO-TXN-0026',
    p_notes => 'DEMO installment 1 (duplicate)'
  );
  perform public.cancel_payment(v_pay, 'DEMO: duplicate payment cancelled by admin', v_admin);

  -- PI3: installments 1-3 (BANK) — installment 1 is fundable again because the
  -- cancelled payment's allocation was reversed by the canonical workflow.
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_i and installment_no between 1 and 3
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_i, 9000.00, current_date - 18, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0027', p_transaction_reference => 'DEMO-BANK-0027',
    p_notes => 'DEMO installments 1-3'
  );

  -- PI4: further booking partial (CASH)
  perform public.record_payment(
    v_bmr_i, 5000.00, current_date - 8, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_i501, 'amount', 5000.00, 'bmr_property_id', v_bp_i501)),
    v_admin, p_receipt_number => 'DEMO-RCP-0028',
    p_notes => 'DEMO booking money top-up'
  );

  -- ===========================================================================
  -- 9. BMR CANCELLATION — BMR B (no payments) through the canonical
  --    cancel_bmr workflow: all 50 installments and the unpaid dev charge
  --    become CANCELLED, the link is CANCELLED. (The plot's status is
  --    deliberately left BOOKED by the product: REQ 11, no manual overrides.)
  -- ===========================================================================
  perform public.cancel_bmr(v_bmr_b, 'DEMO: customer withdrew before any payment', v_admin);

  -- ===========================================================================
  -- 9b. FULL PAYMENT BEFORE REGISTRATION — the land-registration rule (00055)
  --     requires the authoritative v_bmr_ledger balance to be exactly zero
  --     before a deed can be recorded. The two outstanding demo BMRs (D and H)
  --     are therefore fully settled here, exactly like BMR E. The amounts
  --     mirror early_settlement's own remaining-balance computation (booking +
  --     installments + development charges + registration charges, minus
  --     discounts), which validates the amount itself.
  -- ===========================================================================
  select (select coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0)
            from public.bmr_properties bp
           where bp.bmr_id = v_bmr_d and bp.status = 'ACTIVE')
       + (select coalesce(sum(i.amount - i.paid_amount), 0)
            from public.installments i
           where i.bmr_id = v_bmr_d and i.status = 'ACTIVE')
       + (select coalesce(sum(dc.amount_due - dc.paid_amount), 0)
            from public.development_charges dc
           where dc.bmr_id = v_bmr_d and dc.status = 'ACTIVE')
       + (select coalesce(sum(rc.amount - rc.paid_amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_d and rc.status = 'ACTIVE'
             and rc.charge_type <> 'ADJUSTMENT_DISCOUNT')
       - (select coalesce(sum(rc.amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_d and rc.status = 'ACTIVE'
             and rc.charge_type = 'ADJUSTMENT_DISCOUNT')
    into v_rem;
  perform public.early_settlement(v_bmr_d, v_rem, current_date - 10, 'BANK', v_admin,
    'DEMO: full settlement required before land registration');

  select (select coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0)
            from public.bmr_properties bp
           where bp.bmr_id = v_bmr_h and bp.status = 'ACTIVE')
       + (select coalesce(sum(i.amount - i.paid_amount), 0)
            from public.installments i
           where i.bmr_id = v_bmr_h and i.status = 'ACTIVE')
       + (select coalesce(sum(dc.amount_due - dc.paid_amount), 0)
            from public.development_charges dc
           where dc.bmr_id = v_bmr_h and dc.status = 'ACTIVE')
       + (select coalesce(sum(rc.amount - rc.paid_amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_h and rc.status = 'ACTIVE'
             and rc.charge_type <> 'ADJUSTMENT_DISCOUNT')
       - (select coalesce(sum(rc.amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_h and rc.status = 'ACTIVE'
             and rc.charge_type = 'ADJUSTMENT_DISCOUNT')
    into v_rem;
  perform public.early_settlement(v_bmr_h, v_rem, current_date - 10, 'BANK', v_admin,
    'DEMO: full settlement required before land registration');

  -- ===========================================================================
  -- 10. LAND REGISTRATIONS — status-less legal-fact records (3). Legal fields
  --     are immutable after creation; no status values are invented.
  -- ===========================================================================
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, document_storage_key, document_file_name,
     document_file_size, document_mime_type, notes, registered_by, owner_id)
  values
    ('DEMO-DEED-2025-0001', current_date - 60, v_bmr_e, 'Rezaul Karim', 'DEMO Land Development Ltd.',
     3.00, 'Katha', v_admin || '/' || v_bmr_e || '/DEMO-Land-Registration-1001.pdf', 'DEMO-Land-Registration-1001.pdf',
     2148, 'application/pdf', 'DEMO synthetic deed (settled BMR).', v_admin, v_admin),
    ('DEMO-DEED-2025-0002', current_date - 75, v_bmr_d, 'Farhana Rahman', 'DEMO Land Development Ltd.',
     4.00, 'Katha', v_admin || '/' || v_bmr_d || '/DEMO-Land-Registration-1002.pdf', 'DEMO-Land-Registration-1002.pdf',
     2148, 'application/pdf', 'DEMO synthetic deed (three-plot BMR).', v_admin, v_admin),
    ('DEMO-DEED-2025-0003', current_date - 30, v_bmr_h, 'Shirin Sultana', 'DEMO Land Development Ltd.',
     4.00, 'Katha', v_admin || '/' || v_bmr_h || '/DEMO-Land-Registration-1003.pdf', 'DEMO-Land-Registration-1003.pdf',
     2148, 'application/pdf', 'DEMO synthetic deed (registration-charge BMR).', v_admin, v_admin);

  -- ===========================================================================
  -- 11. DOCUMENTS — synthetic metadata rows. The dummy PDF files referenced by
  --     these keys are uploaded to the private buckets by the companion storage
  --     step (see supabase/seed/demo_documents.ps1). Never real IDs.
  -- ===========================================================================
  insert into public.customer_documents
    (customer_id, document_type, storage_key, original_filename, mime_type,
     file_size_bytes, version, is_current, uploaded_by)
  values
    (v_c01, 'NID_FRONT', v_admin || '/' || v_c01 || '/DEMO-Customer-01.pdf', 'DEMO-Customer-01.pdf', 'application/pdf', 2148, 1, true, v_admin),
    (v_c03, 'PHOTO',     v_admin || '/' || v_c03 || '/DEMO-Customer-03.pdf', 'DEMO-Customer-03.pdf', 'application/pdf', 2148, 1, true, v_admin);

  insert into public.bmr_documents
    (bmr_id, document_type, storage_key, original_filename, mime_type,
     file_size_bytes, version, is_current, uploaded_by)
  values
    (v_bmr_a, 'BOOKING_FORM', v_admin || '/' || v_bmr_a || '/DEMO-BMR-Agreement-A.pdf', 'DEMO-BMR-Agreement-A.pdf', 'application/pdf', 2148, 1, true, v_admin),
    (v_bmr_d, 'BOOKING_FORM', v_admin || '/' || v_bmr_d || '/DEMO-BMR-Agreement-D.pdf', 'DEMO-BMR-Agreement-D.pdf', 'application/pdf', 2148, 1, true, v_admin);

  -- ===========================================================================
  -- 12. TRASH — two safe DEMO soft-deletes through the canonical remove_*
  --     RPCs (each writes a deleted_records registry row + audit entry).
  --       * an AVAILABLE plot with no BMR history (purge-safe)
  --       * a customer with no BMR / no current ownership (nominee + phone are
  --         cascaded soft-deleted by the workflow)
  --     Restore/purge are exercised via the Trash UI (ADMIN-only).
  -- ===========================================================================
  perform public.remove_property(v_prop503, v_admin);
  perform public.remove_customer(v_c10, v_admin);

  raise notice 'demo_seed: DEMO universe created (5 projects, 26 properties, 10 customers, 9 BMRs).';
end
$demo_seed$;

commit;















