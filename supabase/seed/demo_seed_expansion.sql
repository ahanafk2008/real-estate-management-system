-- =============================================================================
-- demo_seed_expansion.sql — extends the DEMO universe created by demo_seed.sql
-- with a second tranche of realistic interconnected records for the client
-- demonstration:
--
--   * 21 properties (DEMO-109..112, 207..210, 305..308, 405..408, 505..509)
--   * 16 customers (DEMO-NID-1011..1026) across different districts
--   * 15 BMR accounts (BMR J..X) built ONLY through the canonical RPCs
--     (create_bmr, link_plot_to_bmr, create_registration_charge,
--     record_payment, cancel_payment, refund_payment, cancel_bmr,
--     transfer_ownership, early_settlement). properties / customers /
--     nominees / development_charges / land_registrations use direct
--     inserts — the same deliberate pattern as demo_seed.sql.
--   * 5 BMRs (K, O, Q, U, W) each brought to an exactly zero ledger through
--     early_settlement, then recorded with land registrations
--     (DEMO-DEED-2026-0004..0008)
--   * a refund-then-cancel BMR (canonical 00057 refund-before-cancel path)
--   * receipts continue at DEMO-RCP-0101..0141; BMR numbers continue from
--     bmr_number_seq (225+).
--
-- Design rules (identical to demo_seed.sql):
--   * paid_amount / booking_money_received caches are NEVER hand-written;
--     they are produced exclusively by the allocation RPCs.
--   * Every allocation plan totals EXACTLY the payment amount inside the caps.
--   * Settlement amounts use the same formula early_settlement validates
--     (booking + installments + development + registration minus discounts).
--   * Run order: seed.sql -> demo_seed.sql -> this file (each one guarded,
--     single transaction); demo_cleanup.sql removes the whole DEMO universe
--     again.
--   * Repeatable: guarded on marker property DEMO-109; one transaction, so a
--     failed run leaves no partial data. Never run against production.
--   * Existing demo data and the 'Fake Alpha' base seed are never touched.
-- =============================================================================

-- Safety gate (same contract as seed.sql / demo_seed.sql / migration 00027).
do $$
begin
  if coalesce(current_setting('app.environment', true), 'production') <> 'development' then
    raise exception 'demo seed expansion blocked: app.environment is not ''development'' (current=%)', current_setting('app.environment', true);
  end if;
end $$;

begin;

-- Bind the session to the seeded admin profile so auth.uid() is authoritative
-- inside the financial RPCs (same mechanism as seed.sql / demo_seed.sql).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

do $demo_expansion$
declare
  v_admin  uuid := '00000000-0000-0000-0000-000000000001';

  -- fixed synthetic ids (DEMO universe)
  v_p1 uuid := '00000000-0000-4000-8000-de0000000001'; -- DEMO Green Valley Phase 1
  v_p2 uuid := '00000000-0000-4000-8000-de0000000002'; -- DEMO Green Valley Phase 2
  v_p3 uuid := '00000000-0000-4000-8000-de0000000003'; -- DEMO Riverside Extension
  v_p4 uuid := '00000000-0000-4000-8000-de0000000004'; -- DEMO Lakeside Homes
  v_p5 uuid := '00000000-0000-4000-8000-de0000000005'; -- DEMO Metro Heights

  -- customers (16): de0000000211..de0000000226
  v_c11 uuid := '00000000-0000-4000-8000-de0000000211';
  v_c12 uuid := '00000000-0000-4000-8000-de0000000212';
  v_c13 uuid := '00000000-0000-4000-8000-de0000000213';
  v_c14 uuid := '00000000-0000-4000-8000-de0000000214';
  v_c15 uuid := '00000000-0000-4000-8000-de0000000215';
  v_c16 uuid := '00000000-0000-4000-8000-de0000000216';
  v_c17 uuid := '00000000-0000-4000-8000-de0000000217';
  v_c18 uuid := '00000000-0000-4000-8000-de0000000218';
  v_c19 uuid := '00000000-0000-4000-8000-de0000000219';
  v_c20 uuid := '00000000-0000-4000-8000-de0000000220';
  v_c21 uuid := '00000000-0000-4000-8000-de0000000221';
  v_c22 uuid := '00000000-0000-4000-8000-de0000000222';
  v_c23 uuid := '00000000-0000-4000-8000-de0000000223';
  v_c24 uuid := '00000000-0000-4000-8000-de0000000224';
  v_c25 uuid := '00000000-0000-4000-8000-de0000000225';
  v_c26 uuid := '00000000-0000-4000-8000-de0000000226';

  -- new properties (21): 0109..0112, 0207..0210, 0305..0308, 0405..0408, 0505..0509
  v_prop109 uuid := '00000000-0000-4000-8000-de0000000109';
  v_prop110 uuid := '00000000-0000-4000-8000-de0000000110';
  v_prop111 uuid := '00000000-0000-4000-8000-de0000000111';
  v_prop112 uuid := '00000000-0000-4000-8000-de0000000112';
  v_prop207 uuid := '00000000-0000-4000-8000-de0000000207';
  v_prop208 uuid := '00000000-0000-4000-8000-de0000000208';
  v_prop209 uuid := '00000000-0000-4000-8000-de0000000209';
  v_prop210 uuid := '00000000-0000-4000-8000-de0000000210';
  v_prop305 uuid := '00000000-0000-4000-8000-de0000000305';
  v_prop306 uuid := '00000000-0000-4000-8000-de0000000306';
  v_prop307 uuid := '00000000-0000-4000-8000-de0000000307';
  v_prop308 uuid := '00000000-0000-4000-8000-de0000000308';
  v_prop405 uuid := '00000000-0000-4000-8000-de0000000405';
  v_prop406 uuid := '00000000-0000-4000-8000-de0000000406';
  v_prop407 uuid := '00000000-0000-4000-8000-de0000000407';
  v_prop408 uuid := '00000000-0000-4000-8000-de0000000408';
  v_prop505 uuid := '00000000-0000-4000-8000-de0000000505';
  v_prop506 uuid := '00000000-0000-4000-8000-de0000000506';
  v_prop507 uuid := '00000000-0000-4000-8000-de0000000507';
  v_prop508 uuid := '00000000-0000-4000-8000-de0000000508';
  v_prop509 uuid := '00000000-0000-4000-8000-de0000000509';

  -- BMR ids and property links
  v_bmr_j uuid; v_bp_j109 uuid; v_bp_j110 uuid;
  v_bmr_k uuid; v_bp_k505 uuid;
  v_bmr_l uuid; v_bp_l207 uuid;
  v_bmr_m uuid; v_bp_m305 uuid; v_bp_m306 uuid;
  v_bmr_n uuid; v_bp_n405 uuid;
  v_bmr_o uuid; v_bp_o506 uuid;
  v_bmr_p uuid; v_bp_p111 uuid;
  v_bmr_q uuid; v_bp_q307 uuid;
  v_bmr_r uuid; v_bp_r406 uuid; v_bp_r407 uuid;
  v_bmr_s uuid; v_bp_s208 uuid;
  v_bmr_t uuid; v_bp_t209 uuid;
  v_bmr_u uuid; v_bp_u507 uuid;
  v_bmr_v uuid; v_bp_v508 uuid; v_bp_v509 uuid;
  v_bmr_w uuid; v_bp_w308 uuid;
  v_bmr_x uuid; v_bp_x408 uuid;

  -- charges / payments / plan scratch
  v_dc_id uuid;
  v_rc_id uuid;
  v_pay uuid;
  v_alloc uuid;
  v_refund uuid;
  v_plan jsonb;
  v_rem numeric(14, 2);
  r record;
begin

  ---------------------------------------------------------------------------
  -- Idempotence guard: if the marker property DEMO-109 already exists, the
  -- expansion has already been applied (one transaction -> no partial state).
  ---------------------------------------------------------------------------
  if exists (select 1 from public.properties where project_id = v_p1 and plot_number = 'DEMO-109' and deleted_at is null) then
    raise notice 'demo_seed_expansion: already applied; skipping.';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- 1. PROPERTIES (21) — direct insert, same pattern as demo_seed.sql.
  --    Plot numbers are unique per project (idx_prop_project_plot).
  ---------------------------------------------------------------------------
  insert into public.properties (id, project_id, plot_number, size, size_unit, price, status, map_row, map_col, notes, owner_id) values
    (v_prop109, v_p1, 'DEMO-109', 3.00, 'Katha', 480000.00, 'AVAILABLE', 1, 9, 'Corner plot, south facing, 20 ft road.',      v_admin),
    (v_prop110, v_p1, 'DEMO-110', 3.00, 'Katha', 460000.00, 'AVAILABLE', 2, 10, 'Open sky view, 20 ft road.',                 v_admin),
    (v_prop111, v_p1, 'DEMO-111', 3.00, 'Katha', 470000.00, 'AVAILABLE', 2, 11, 'Near community park, 15 ft road.',            v_admin),
    (v_prop112, v_p1, 'DEMO-112', 3.00, 'Katha', 450000.00, 'AVAILABLE', 3, 12, 'Quiet block, adjacent to green zone.',        v_admin),
    (v_prop207, v_p2, 'DEMO-207', 3.00, 'Katha', 440000.00, 'AVAILABLE', 1, 7,  'Facing main access road.',                    v_admin),
    (v_prop208, v_p2, 'DEMO-208', 3.00, 'Katha', 455000.00, 'AVAILABLE', 1, 8,  'Corner plot with wide frontage.',             v_admin),
    (v_prop209, v_p2, 'DEMO-209', 3.00, 'Katha', 465000.00, 'AVAILABLE', 2, 9,  'South-west corner, sunset view.',             v_admin),
    (v_prop210, v_p2, 'DEMO-210', 3.00, 'Katha', 445000.00, 'AVAILABLE', 2, 10, 'Backyard neighbour to Lakeview buffer.',      v_admin),
    (v_prop305, v_p3, 'DEMO-305', 3.00, 'Katha', 520000.00, 'AVAILABLE', 1, 5,  'Riverside front row.',                        v_admin),
    (v_prop306, v_p3, 'DEMO-306', 3.00, 'Katha', 505000.00, 'AVAILABLE', 1, 6,  'Riverside second row, breezy.',               v_admin),
    (v_prop307, v_p3, 'DEMO-307', 3.00, 'Katha', 515000.00, 'AVAILABLE', 2, 7,  'Wide roadside plot, 25 ft road.',             v_admin),
    (v_prop308, v_p3, 'DEMO-308', 3.00, 'Katha', 495000.00, 'AVAILABLE', 2, 8,  'Elevated plot, flood safe.',                  v_admin),
    (v_prop405, v_p4, 'DEMO-405', 3.00, 'Katha', 360000.00, 'AVAILABLE', 1, 5,  'Near lake walkway.',                          v_admin),
    (v_prop406, v_p4, 'DEMO-406', 3.00, 'Katha', 375000.00, 'AVAILABLE', 1, 6,  'Lake facing, premium block.',                 v_admin),
    (v_prop407, v_p4, 'DEMO-407', 3.20, 'Katha', 380000.00, 'AVAILABLE', 2, 7,  'Extra width, garden potential.',              v_admin),
    (v_prop408, v_p4, 'DEMO-408', 3.00, 'Katha', 355000.00, 'AVAILABLE', 2, 8,  'Quiet cul-de-sac block.',                     v_admin),
    (v_prop505, v_p5, 'DEMO-505', 2.50, 'Katha', 580000.00, 'AVAILABLE', 1, 5,  'Close to metro station gate 2.',              v_admin),
    (v_prop506, v_p5, 'DEMO-506', 2.50, 'Katha', 590000.00, 'AVAILABLE', 1, 6,  'Executive block, wide road.',                 v_admin),
    (v_prop507, v_p5, 'DEMO-507', 2.50, 'Katha', 570000.00, 'AVAILABLE', 2, 7,  'Next to community centre.',                   v_admin),
    (v_prop508, v_p5, 'DEMO-508', 3.00, 'Katha', 610000.00, 'AVAILABLE', 2, 8,  'Large family plot, park adjacent.',           v_admin),
    (v_prop509, v_p5, 'DEMO-509', 2.50, 'Katha', 565000.00, 'AVAILABLE', 3, 9,  'Corner plot, easy access.',                   v_admin);

  ---------------------------------------------------------------------------
  -- 2. CUSTOMERS (16) — varied districts, professions, contact details.
  --    All clearly synthetic, all owned by the demo admin.
  ---------------------------------------------------------------------------
  insert into public.customers
    (id, full_name, father_name, mother_name, date_of_birth, phone, alternate_phone,
     email, nid, address, profession, status, owner_id)
  values
    (v_c11, 'Minhaj Uddin Chowdhury', 'Nurul Amin Chowdhury', 'Roksana Begum',  '1978-04-16', '01711000011', '01811000011', 'minhaj.demo@example.test', 'DEMO-NID-1011', 'House 22, DEMO GEC More, Chattogram', 'Businessman',        'ACTIVE', v_admin),
    (v_c12, 'Ayesha Siddiqua',        'Kawsar Ali',           'Farida Begum',   '1987-09-02', '01711000012', '01511000012', 'ayesha.demo@example.test',  'DEMO-NID-1012', 'DEMO Zindabazar, Sylhet',             'University Lecturer', 'ACTIVE', v_admin),
    (v_c13, 'Rafiqul Islam',          'Abdul Gafur',          'Khaleda Begum',  '1965-12-28', '01711000013', null,          'rafiqul.demo@example.test', 'DEMO-NID-1013', 'DEMO Kandirpar, Cumilla',             'Wholesale Grocer',    'ACTIVE', v_admin),
    (v_c14, 'Shahanara Begum',        'Motiur Rahman',        'Hasina Begum',   '1976-06-19', '01711000014', null,          'shahanara.demo@example.test', 'DEMO-NID-1014', 'DEMO Sonadanga, Khulna',              'School Teacher',      'ACTIVE', v_admin),
    (v_c15, 'Anisur Rahman',          'Abdul Mannan',         'Rasheda Begum',  '1970-03-08', '01711000015', '01911000015', 'anisur.demo@example.test',  'DEMO-NID-1015', 'DEMO Shaheb Bazar, Rajshahi',         'Retired Bank Officer','ACTIVE', v_admin),
    (v_c16, 'Tania Akther',           'Mizanur Rahman',       'Rina Begum',     '1992-11-23', '01711000016', null,          'tania.demo@example.test',   'DEMO-NID-1016', 'DEMO Bara Mogbazar, Dhaka',           'Business Analyst',    'ACTIVE', v_admin),
    (v_c17, 'Belal Hossain',          'Abdul Hakim',          'Safia Begum',    '1984-07-05', '01711000017', '01611000017', 'belal.demo@example.test',   'DEMO-NID-1017', 'DEMO Tongi Bazar, Gazipur',           'Factory Owner',       'ACTIVE', v_admin),
    (v_c18, 'Mahmuda Khatun',         'Abdul Latif',          'Mariam Begum',   '1981-01-15', '01711000018', null,          'mahmuda.demo@example.test', 'DEMO-NID-1018', 'DEMO Sadar Road, Barishal',           'Pharmacist',          'ACTIVE', v_admin),
    (v_c19, 'Farhana Yasmin',        'Yousuf Ali',          'Nurjahan Begum',  '1985-02-14', '01711000019', '01811000019', 'farhana.demo@example.test', 'DEMO-NID-1019', 'DEMO Dhanmondi 27, Dhaka',        'Consultant Physician', 'ACTIVE', v_admin),
    (v_c20, 'Kamrul Hasan',          'Golam Mostafa',       'Amina Begum',     '1979-08-30', '01711000020', null,          'kamrul.demo@example.test',  'DEMO-NID-1020', 'DEMO Chorpara, Mymensingh',       'Executive Engineer',   'ACTIVE', v_admin),
    (v_c21, 'Salma Parvin',          'Siddiqur Rahman',     'Jahanara Begum',  '1988-12-05', '01711000021', '01911000021', 'salma.demo@example.test',   'DEMO-NID-1021', 'DEMO Station Road, Rangpur',      'Nurse',                'ACTIVE', v_admin),
    (v_c22, 'Jashim Uddin Talukder', 'Ekramul Talukder',    'Rahima Khatun',   '1974-05-21', '01711000022', null,          'jashim.demo@example.test',  'DEMO-NID-1022', 'DEMO Khanpur, Narayanganj',       'Textile Trader',       'ACTIVE', v_admin),
    (v_c23, 'Rownak Jahan',          'Mahbub Alam',         'Shefali Begum',   '1990-07-19', '01711000023', '01611000023', 'rownak.demo@example.test',  'DEMO-NID-1023', 'DEMO Uttara Sector 7, Dhaka',     'Software Engineer',    'ACTIVE', v_admin),
    (v_c24, 'Mizanur Rahman Mollah', 'Afsar Uddin Mollah',  'Laila Arjuman',   '1968-10-02', '01711000024', null,          'mizanur.demo@example.test', 'DEMO-NID-1024', 'DEMO Goalanda, Faridpur',         'Agro Business',        'ACTIVE', v_admin),
    (v_c25, 'Shirin Akter',          'Nurul Absar',         'Rahela Khatun',   '1983-03-27', '01711000025', '01811000025', 'shirin.demo@example.test',  'DEMO-NID-1025', 'DEMO Kolatoli Road, Cox''s Bazar', 'Hotel Executive',     'ACTIVE', v_admin),
    (v_c26, 'Habibur Rahman',        'Abdur Rashid',        'Halima Khatun',   '1972-01-09', '01711000026', null,          'habib.demo@example.test',   'DEMO-NID-1026', 'DEMO Sherpur Road, Bogura',       'Advocate',             'ACTIVE', v_admin);

  -- nominees for a few of the new customers (at most one current per customer)
  insert into public.nominees (customer_id, full_name, relation, nid, date_of_birth, phone, address) values
    (v_c11, 'Nafisa Chowdhury', 'Wife',     'DEMO-NID-2011', '1982-09-12', null, 'House 22, DEMO GEC More, Chattogram'),
    (v_c12, 'Farhan Siddique',  'Husband',  'DEMO-NID-2012', '1985-04-08', null, 'DEMO Zindabazar, Sylhet'),
    (v_c19, 'Zara Yasmin',      'Daughter', 'DEMO-NID-2019', '2014-06-21', null, 'DEMO Dhanmondi 27, Dhaka'),
    (v_c21, 'Ridwan Parvin',    'Husband',  'DEMO-NID-2021', '1986-11-30', null, 'DEMO Station Road, Rangpur'),
    (v_c26, 'Sumaiya Rahman',   'Wife',     'DEMO-NID-2026', '1978-08-17', null, 'DEMO Sherpur Road, Bogura');

  ---------------------------------------------------------------------------
  -- 3. BMR ACCOUNTS (15, J..X) — created ONLY via create_bmr (generates the
  --    shared 50-installment schedule + initial ownership period + audit row).
  --    BMR numbers continue from bmr_number_seq (base demo ended at 224).
  ---------------------------------------------------------------------------
  v_bmr_j := public.create_bmr(v_c11, v_p1, 3000.00, v_admin); -- J: 2 plots, strong progress
  v_bmr_k := public.create_bmr(v_c12, v_p5, 5000.00, v_admin); -- K: fully settled -> registration
  v_bmr_l := public.create_bmr(v_c13, v_p2, 2800.00, v_admin); -- L: behind schedule (booking partial only)
  v_bmr_m := public.create_bmr(v_c14, v_p3, 3200.00, v_admin); -- M: 2 plots, dev+reg partial payer
  v_bmr_n := public.create_bmr(v_c15, v_p4, 2600.00, v_admin); -- N: refund-then-cancel (00057 path)
  v_bmr_o := public.create_bmr(v_c16, v_p5, 4500.00, v_admin); -- O: fully settled -> registration
  v_bmr_p := public.create_bmr(v_c17, v_p1, 3000.00, v_admin); -- P: bounced cheque, recovered
  v_bmr_q := public.create_bmr(v_c18, v_p3, 3200.00, v_admin); -- Q: fully settled -> registration
  v_bmr_r := public.create_bmr(v_c19, v_p4, 2600.00, v_admin); -- R: 2 plots, ownership transfer
  v_bmr_s := public.create_bmr(v_c20, v_p2, 2800.00, v_admin); -- S: up to date, upcoming installments
  v_bmr_t := public.create_bmr(v_c21, v_p2, 2800.00, v_admin); -- T: mobile-banking payer, dev partial
  v_bmr_u := public.create_bmr(v_c22, v_p5, 5000.00, v_admin); -- U: fully settled -> registration
  v_bmr_v := public.create_bmr(v_c23, v_p5, 4500.00, v_admin); -- V: 2 plots, brand-new booking
  v_bmr_w := public.create_bmr(v_c24, v_p3, 3000.00, v_admin); -- W: fully settled -> registration
  v_bmr_x := public.create_bmr(v_c25, v_p4, 2600.00, v_admin); -- X: booking done, installments upcoming

  ---------------------------------------------------------------------------
  -- 4. BMR <-> PROPERTY LINKS (19) — via link_plot_to_bmr (plots become
  --    BOOKED; DEMO-112 and DEMO-210 stay AVAILABLE). Same-project rule
  --    (REQ 7) respected; J, M, R and V carry two plots each.
  ---------------------------------------------------------------------------
  v_bp_j109 := public.link_plot_to_bmr(v_bmr_j, v_prop109, current_date - 95,  60000.00, v_admin);
  v_bp_j110 := public.link_plot_to_bmr(v_bmr_j, v_prop110, current_date - 95,  50000.00, v_admin);
  v_bp_k505 := public.link_plot_to_bmr(v_bmr_k, v_prop505, current_date - 300, 55000.00, v_admin);
  v_bp_l207 := public.link_plot_to_bmr(v_bmr_l, v_prop207, current_date - 110, 45000.00, v_admin);
  v_bp_m305 := public.link_plot_to_bmr(v_bmr_m, v_prop305, current_date - 130, 50000.00, v_admin);
  v_bp_m306 := public.link_plot_to_bmr(v_bmr_m, v_prop306, current_date - 130, 45000.00, v_admin);
  v_bp_n405 := public.link_plot_to_bmr(v_bmr_n, v_prop405, current_date - 45,  35000.00, v_admin);
  v_bp_o506 := public.link_plot_to_bmr(v_bmr_o, v_prop506, current_date - 260, 55000.00, v_admin);
  v_bp_p111 := public.link_plot_to_bmr(v_bmr_p, v_prop111, current_date - 60,  47000.00, v_admin);
  v_bp_q307 := public.link_plot_to_bmr(v_bmr_q, v_prop307, current_date - 280, 50000.00, v_admin);
  v_bp_r406 := public.link_plot_to_bmr(v_bmr_r, v_prop406, current_date - 75,  50000.00, v_admin);
  v_bp_r407 := public.link_plot_to_bmr(v_bmr_r, v_prop407, current_date - 75,  55000.00, v_admin);
  v_bp_s208 := public.link_plot_to_bmr(v_bmr_s, v_prop208, current_date - 70,  46000.00, v_admin);
  v_bp_t209 := public.link_plot_to_bmr(v_bmr_t, v_prop209, current_date - 40,  46500.00, v_admin);
  v_bp_u507 := public.link_plot_to_bmr(v_bmr_u, v_prop507, current_date - 320, 57000.00, v_admin);
  v_bp_v508 := public.link_plot_to_bmr(v_bmr_v, v_prop508, current_date - 25,  60000.00, v_admin);
  v_bp_v509 := public.link_plot_to_bmr(v_bmr_v, v_prop509, current_date - 25,  55000.00, v_admin);
  v_bp_w308 := public.link_plot_to_bmr(v_bmr_w, v_prop308, current_date - 240, 48000.00, v_admin);
  v_bp_x408 := public.link_plot_to_bmr(v_bmr_x, v_prop408, current_date - 15,  35000.00, v_admin);

  ---------------------------------------------------------------------------
  -- 5. DEVELOPMENT CHARGES (13) — direct insert is the canonical create path
  --    (same as demo_seed.sql); paid_amount stays 0 and is ONLY ever moved by
  --    allocation triggers. States produced: UNPAID / PARTIALLY_PAID / PAID
  --    (via later allocations) / CANCELLED (BMR N via cancel_bmr).
  ---------------------------------------------------------------------------
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_j, v_bp_j109, 'Road Development',      25000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_j, null,      'WASA Connection',       15000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_k, null,      'Utility Connection',    18000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_l, null,      'Boundary Development',  12000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_m, null,      'Electricity Connection', 14000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_m, v_bp_m306, 'Drainage',            8000.00,  0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_n, null,      'Boundary Development',  9000.00,  0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_o, null,      'Utility Connection',    20000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_p, null,      'Drainage',              9000.00,  0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_q, null,      'Road Development',      22000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_t, null,      'WASA Connection',       12000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_u, null,      'Utility Connection',    20000.00, 0, 'ACTIVE');
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) values (v_bmr_w, null,      'Road Development',      24000.00, 0, 'ACTIVE');

  ---------------------------------------------------------------------------
  -- 6. REGISTRATION CHARGES (15) — via the create_registration_charge RPC.
  --    Multiple types, staggered due dates (one already past), a loyalty
  --    ADJUSTMENT_DISCOUNT, and unpaid/partial/paid coverage via payments.
  ---------------------------------------------------------------------------
  perform public.create_registration_charge(v_bmr_j, 'REGISTRATION_FEE',    'DEMO registration fee',    12000.00, current_date + 45,  v_admin);
  perform public.create_registration_charge(v_bmr_j, 'STAMP_DUTY',          'DEMO stamp duty',           7000.00, current_date + 45,  v_admin);
  perform public.create_registration_charge(v_bmr_k, 'REGISTRATION_FEE',    'DEMO registration fee',    10000.00, current_date + 5,   v_admin);
  perform public.create_registration_charge(v_bmr_l, 'LOCAL_GOVERNMENT_TAX','DEMO local government tax',  2500.00, current_date - 10, v_admin);
  perform public.create_registration_charge(v_bmr_m, 'REGISTRATION_FEE',    'DEMO registration fee',    15000.00, current_date + 30,  v_admin);
  perform public.create_registration_charge(v_bmr_m, 'STAMP_DUTY',          'DEMO stamp duty',           8000.00, current_date + 30,  v_admin);
  perform public.create_registration_charge(v_bmr_m, 'ADJUSTMENT_DISCOUNT', 'DEMO loyalty discount',     3000.00, null,               v_admin);
  perform public.create_registration_charge(v_bmr_o, 'REGISTRATION_FEE',    'DEMO registration fee',     9000.00, current_date + 7,   v_admin);
  perform public.create_registration_charge(v_bmr_q, 'REGISTRATION_FEE',    'DEMO registration fee',    11000.00, current_date + 10,  v_admin);
  perform public.create_registration_charge(v_bmr_q, 'MUTATION_NAMJARI',    'DEMO mutation (namjari)',   3500.00, current_date + 10,  v_admin);
  perform public.create_registration_charge(v_bmr_s, 'REGISTRATION_FEE',    'DEMO registration fee',    13000.00, current_date + 90,  v_admin);
  perform public.create_registration_charge(v_bmr_t, 'REGISTRATION_FEE',    'DEMO registration fee',    12500.00, current_date + 60,  v_admin);
  perform public.create_registration_charge(v_bmr_u, 'REGISTRATION_FEE',    'DEMO registration fee',     8000.00, current_date + 3,   v_admin);
  perform public.create_registration_charge(v_bmr_w, 'REGISTRATION_FEE',    'DEMO registration fee',     9500.00, current_date + 8,   v_admin);
  perform public.create_registration_charge(v_bmr_x, 'STAMP_DUTY',          'DEMO stamp duty',           6000.00, current_date + 120, v_admin);

  ---------------------------------------------------------------------------
  -- 7. PAYMENTS — ALL through record_payment. Every allocation plan totals
  --    EXACTLY the payment amount; paid_amount / booking_money_received
  --    caches are maintained only by the allocation triggers. Section 9 then
  --    settles K/O/Q/U/W through early_settlement so the deeds in section 10
  --    satisfy the migration-00055 zero-ledger guard.
  ---------------------------------------------------------------------------

  -- PJ1: booking in full across both J plots (CASH)
  perform public.record_payment(
    v_bmr_j, 110000.00, current_date - 95, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_j109, 'amount', 60000.00, 'bmr_property_id', v_bp_j109),
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_j110, 'amount', 50000.00, 'bmr_property_id', v_bp_j110)
    ),
    v_admin, p_receipt_number => 'DEMO-RCP-0101',
    p_notes => 'DEMO booking money in full (two plots)'
  );

  -- PJ2: installments 1-10 (BANK)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_j and installment_no between 1 and 10
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_j, 30000.00, current_date - 60, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0102', p_transaction_reference => 'DEMO-BANK-0102',
    p_notes => 'DEMO installments 1-10'
  );

  -- PJ3: installments 11-18 (MOBILE_BANKING)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_j and installment_no between 11 and 18
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_j, 24000.00, current_date - 30, 'MOBILE_BANKING', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0103', p_mobile_banking_provider => 'bKash',
    p_transaction_reference => 'DEMO-TXN-0103', p_notes => 'DEMO installments 11-18'
  );

  -- PJ4: road development charge IN FULL + WASA partial = 30000 (CHEQUE)
  select id into v_dc_id from public.development_charges
   where bmr_id = v_bmr_j and label = 'Road Development';
  v_plan := jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 25000.00, 'bmr_property_id', v_bp_j109));
  select id into v_dc_id from public.development_charges
   where bmr_id = v_bmr_j and label = 'WASA Connection';
  v_plan := v_plan || jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 5000.00, 'bmr_property_id', null);
  perform public.record_payment(
    v_bmr_j, 30000.00, current_date - 20, 'CHEQUE', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0104', p_cheque_number => 'CHQ-DEMO-0104',
    p_cheque_date => current_date - 21, p_bank_name => 'BRAC Bank PLC',
    p_notes => 'DEMO road development in full + WASA partial'
  );

  -- PK1: K booking in full (BANK)
  perform public.record_payment(
    v_bmr_k, 55000.00, current_date - 298, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_k505, 'amount', 55000.00, 'bmr_property_id', v_bp_k505)),
    v_admin, p_receipt_number => 'DEMO-RCP-0105', p_transaction_reference => 'DEMO-BANK-0105',
    p_notes => 'DEMO booking money in full'
  );

  -- PK2: installments 1-20 (BANK)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_k and installment_no between 1 and 20
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 5000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_k, 100000.00, current_date - 250, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0106', p_transaction_reference => 'DEMO-BANK-0106',
    p_notes => 'DEMO installments 1-20'
  );

  -- PK3: utility dev charge in full (BANK)
  select id into v_dc_id from public.development_charges where bmr_id = v_bmr_k;
  perform public.record_payment(
    v_bmr_k, 18000.00, current_date - 200, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 18000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0107', p_transaction_reference => 'DEMO-BANK-0107',
    p_notes => 'DEMO utility connection in full'
  );

  -- PK4: registration fee in full (BANK) -> K ledger reaches zero
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_k and charge_type = 'REGISTRATION_FEE';
  perform public.record_payment(
    v_bmr_k, 10000.00, current_date - 30, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 10000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0108', p_transaction_reference => 'DEMO-BANK-0108',
    p_notes => 'DEMO registration fee in full'
  );

  -- PL1: L booking partial only (CASH) — 10000 of the 45000 booking money;
  -- booked 110 days ago -> realistic behind-schedule backlog.
  perform public.record_payment(
    v_bmr_l, 10000.00, current_date - 108, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_l207, 'amount', 10000.00, 'bmr_property_id', v_bp_l207)),
    v_admin, p_receipt_number => 'DEMO-RCP-0109',
    p_notes => 'DEMO booking money partial (behind schedule)'
  );

  -- PM1: M bookings in full for both plots (BANK)
  perform public.record_payment(
    v_bmr_m, 95000.00, current_date - 128, 'BANK',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_m305, 'amount', 50000.00, 'bmr_property_id', v_bp_m305),
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_m306, 'amount', 45000.00, 'bmr_property_id', v_bp_m306)
    ),
    v_admin, p_receipt_number => 'DEMO-RCP-0110', p_transaction_reference => 'DEMO-BANK-0110',
    p_notes => 'DEMO booking money in full (two plots)'
  );

  -- PM2: installments 1-6 (BANK)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_m and installment_no between 1 and 6
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3200.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_m, 19200.00, current_date - 80, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0111', p_transaction_reference => 'DEMO-BANK-0111',
    p_notes => 'DEMO installments 1-6'
  );

  -- PM3: electricity connection in full + drainage partial = 20000 (CASH)
  select id into v_dc_id from public.development_charges
   where bmr_id = v_bmr_m and label = 'Electricity Connection';
  v_plan := jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 14000.00, 'bmr_property_id', null));
  select id into v_dc_id from public.development_charges
   where bmr_id = v_bmr_m and label = 'Drainage';
  v_plan := v_plan || jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 6000.00, 'bmr_property_id', v_bp_m306);
  perform public.record_payment(
    v_bmr_m, 20000.00, current_date - 50, 'CASH', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0112',
    p_notes => 'DEMO electricity in full + drainage partial'
  );

  -- PM4: registration fee in full + stamp duty partial = 20000 (CHEQUE)
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_m and charge_type = 'REGISTRATION_FEE';
  v_plan := jsonb_build_array(jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 15000.00, 'bmr_property_id', null));
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_m and charge_type = 'STAMP_DUTY';
  v_plan := v_plan || jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 5000.00, 'bmr_property_id', null);
  perform public.record_payment(
    v_bmr_m, 20000.00, current_date - 15, 'CHEQUE', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0113', p_cheque_number => 'CHQ-DEMO-0113',
    p_cheque_date => current_date - 16, p_bank_name => 'Islami Bank Bangladesh PLC',
    p_notes => 'DEMO registration fee in full + stamp duty partial'
  );

  -- PN1: N booking partial (MOBILE_BANKING) — refunded + cancelled in section 9
  perform public.record_payment(
    v_bmr_n, 15000.00, current_date - 42, 'MOBILE_BANKING',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_n405, 'amount', 15000.00, 'bmr_property_id', v_bp_n405)),
    v_admin, p_receipt_number => 'DEMO-RCP-0114', p_mobile_banking_provider => 'Nagad',
    p_transaction_reference => 'DEMO-TXN-0114', p_notes => 'DEMO booking money partial'
  );

  -- PO1: O booking in full (BANK)
  perform public.record_payment(
    v_bmr_o, 55000.00, current_date - 258, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_o506, 'amount', 55000.00, 'bmr_property_id', v_bp_o506)),
    v_admin, p_receipt_number => 'DEMO-RCP-0115', p_transaction_reference => 'DEMO-BANK-0115',
    p_notes => 'DEMO booking money in full'
  );

  -- PO2: installments 1-30 (BANK)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_o and installment_no between 1 and 30
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 4500.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_o, 135000.00, current_date - 150, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0116', p_transaction_reference => 'DEMO-BANK-0116',
    p_notes => 'DEMO installments 1-30'
  );

  -- PO3: utility dev charge in full (BANK)
  select id into v_dc_id from public.development_charges where bmr_id = v_bmr_o;
  perform public.record_payment(
    v_bmr_o, 20000.00, current_date - 90, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 20000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0117', p_transaction_reference => 'DEMO-BANK-0117',
    p_notes => 'DEMO utility connection in full'
  );

  -- PO4: registration fee in full (BANK) -> O ledger reaches zero
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_o and charge_type = 'REGISTRATION_FEE';
  perform public.record_payment(
    v_bmr_o, 9000.00, current_date - 25, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 9000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0118', p_transaction_reference => 'DEMO-BANK-0118',
    p_notes => 'DEMO registration fee in full'
  );

  -- PP1: P booking partial (CASH)
  perform public.record_payment(
    v_bmr_p, 20000.00, current_date - 58, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_p111, 'amount', 20000.00, 'bmr_property_id', v_bp_p111)),
    v_admin, p_receipt_number => 'DEMO-RCP-0119',
    p_notes => 'DEMO booking money partial'
  );

  -- PP2: installment 1 by CHEQUE — later CANCELLED (bounced)
  select id into r.id from public.installments where bmr_id = v_bmr_p and installment_no = 1;
  v_pay := public.record_payment(
    v_bmr_p, 3000.00, current_date - 40, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0120', p_cheque_number => 'CHQ-DEMO-0120',
    p_cheque_date => current_date - 41, p_bank_name => 'Sonali Bank PLC',
    p_notes => 'DEMO installment 1 (cheque later bounced)'
  );
  perform public.cancel_payment(v_pay, 'DEMO: cheque bounced — payment cancelled', v_admin);

  -- PP3: installments 1-4 recovered (MOBILE_BANKING)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_p and installment_no between 1 and 4
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_p, 12000.00, current_date - 12, 'MOBILE_BANKING', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0121', p_mobile_banking_provider => 'Upay',
    p_transaction_reference => 'DEMO-TXN-0121', p_notes => 'DEMO installments 1-4 (after cheque bounce)'
  );

  -- PQ1: Q booking in full (BANK)
  perform public.record_payment(
    v_bmr_q, 50000.00, current_date - 278, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_q307, 'amount', 50000.00, 'bmr_property_id', v_bp_q307)),
    v_admin, p_receipt_number => 'DEMO-RCP-0122', p_transaction_reference => 'DEMO-BANK-0122',
    p_notes => 'DEMO booking money in full'
  );

  -- PQ2: installments 1-40 (BANK)
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_q and installment_no between 1 and 40
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3200.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_q, 128000.00, current_date - 220, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0123', p_transaction_reference => 'DEMO-BANK-0123',
    p_notes => 'DEMO installments 1-40'
  );

  -- PQ3: road development charge in full (BANK)
  select id into v_dc_id from public.development_charges where bmr_id = v_bmr_q;
  perform public.record_payment(
    v_bmr_q, 22000.00, current_date - 100, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 22000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0124', p_transaction_reference => 'DEMO-BANK-0124',
    p_notes => 'DEMO road development in full'
  );

  -- PQ4: registration fee + mutation in full (BANK) -> Q ledger reaches zero
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_q and charge_type = 'REGISTRATION_FEE';
  v_plan := jsonb_build_array(jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 11000.00, 'bmr_property_id', null));
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_q and charge_type = 'MUTATION_NAMJARI';
  v_plan := v_plan || jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 3500.00, 'bmr_property_id', null);
  perform public.record_payment(
    v_bmr_q, 14500.00, current_date - 40, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0125', p_transaction_reference => 'DEMO-BANK-0125',
    p_notes => 'DEMO registration fee + mutation in full'
  );

  -- PR1: R bookings in full for both plots (CASH)
  perform public.record_payment(
    v_bmr_r, 105000.00, current_date - 73, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_r406, 'amount', 50000.00, 'bmr_property_id', v_bp_r406),
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_r407, 'amount', 55000.00, 'bmr_property_id', v_bp_r407)
    ),
    v_admin, p_receipt_number => 'DEMO-RCP-0126',
    p_notes => 'DEMO booking money in full (two plots)'
  );

  -- PR2: installments 1-2 (CASH) — ownership then transfers to c20
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_r and installment_no between 1 and 2
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 2600.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_r, 5200.00, current_date - 55, 'CASH', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0127',
    p_notes => 'DEMO installments 1-2'
  );

  -- PR3: ownership transfer c19 -> c20 (canonical path; cache trigger updates
  -- bmr_accounts.customer_id). installment 3 onwards continues under c20.
  perform public.transfer_ownership(
    v_bmr_r, v_c20, current_date - 18, v_admin,
    'DEMO: ownership transferred to Kamrul Hasan'
  );

  -- PS1: S booking in full (BANK) + installments 1-3 -> up to date
  perform public.record_payment(
    v_bmr_s, 46000.00, current_date - 68, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_s208, 'amount', 46000.00, 'bmr_property_id', v_bp_s208)),
    v_admin, p_receipt_number => 'DEMO-RCP-0128', p_transaction_reference => 'DEMO-BANK-0128',
    p_notes => 'DEMO booking money in full'
  );
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_s and installment_no between 1 and 3
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 2800.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_s, 8400.00, current_date - 28, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0129', p_transaction_reference => 'DEMO-BANK-0129',
    p_notes => 'DEMO installments 1-3'
  );

  -- PT1: T booking partial (MOBILE_BANKING) + installments 1-2 (MOBILE_BANKING)
  perform public.record_payment(
    v_bmr_t, 12000.00, current_date - 38, 'MOBILE_BANKING',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_t209, 'amount', 12000.00, 'bmr_property_id', v_bp_t209)),
    v_admin, p_receipt_number => 'DEMO-RCP-0130', p_mobile_banking_provider => 'bKash',
    p_transaction_reference => 'DEMO-TXN-0130', p_notes => 'DEMO booking money partial'
  );
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_t and installment_no between 1 and 2
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 2800.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_t, 5600.00, current_date - 10, 'MOBILE_BANKING', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0131', p_mobile_banking_provider => 'Rocket',
    p_transaction_reference => 'DEMO-TXN-0131', p_notes => 'DEMO installments 1-2'
  );

  -- PU1: U booking in full (CHEQUE) + installments 1-32 (BANK) + utility dev
  -- charge in full + registration fee in full -> ledger zero -> registration.
  perform public.record_payment(
    v_bmr_u, 57000.00, current_date - 318, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_u507, 'amount', 57000.00, 'bmr_property_id', v_bp_u507)),
    v_admin, p_receipt_number => 'DEMO-RCP-0132', p_cheque_number => 'CHQ-DEMO-0132',
    p_cheque_date => current_date - 319, p_bank_name => 'City Bank PLC',
    p_notes => 'DEMO booking money in full'
  );
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_u and installment_no between 1 and 32
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 5000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_u, 160000.00, current_date - 190, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0133', p_transaction_reference => 'DEMO-BANK-0133',
    p_notes => 'DEMO installments 1-32'
  );
  select id into v_dc_id from public.development_charges where bmr_id = v_bmr_u;
  perform public.record_payment(
    v_bmr_u, 20000.00, current_date - 120, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 20000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0134', p_transaction_reference => 'DEMO-BANK-0134',
    p_notes => 'DEMO utility connection in full'
  );
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_u and charge_type = 'REGISTRATION_FEE';
  perform public.record_payment(
    v_bmr_u, 8000.00, current_date - 20, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 8000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0135', p_transaction_reference => 'DEMO-BANK-0135',
    p_notes => 'DEMO registration fee in full'
  );

  -- PV1: V bookings in full for both plots (MOBILE_BANKING) — brand-new booking
  perform public.record_payment(
    v_bmr_v, 115000.00, current_date - 23, 'MOBILE_BANKING',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_v508, 'amount', 60000.00, 'bmr_property_id', v_bp_v508),
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_v509, 'amount', 55000.00, 'bmr_property_id', v_bp_v509)
    ),
    v_admin, p_receipt_number => 'DEMO-RCP-0136', p_mobile_banking_provider => 'bKash',
    p_transaction_reference => 'DEMO-TXN-0136', p_notes => 'DEMO booking money in full (two plots)'
  );

  -- PW1: W booking in full (BANK) + installments 1-25 (BANK) + road dev in
  -- full + registration fee in full -> ledger zero -> registration.
  perform public.record_payment(
    v_bmr_w, 48000.00, current_date - 238, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_w308, 'amount', 48000.00, 'bmr_property_id', v_bp_w308)),
    v_admin, p_receipt_number => 'DEMO-RCP-0137', p_transaction_reference => 'DEMO-BANK-0137',
    p_notes => 'DEMO booking money in full'
  );
  v_plan := '[]'::jsonb;
  for r in select id from public.installments
           where bmr_id = v_bmr_w and installment_no between 1 and 25
           order by installment_no
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', 3000.00, 'bmr_property_id', null);
  end loop;
  perform public.record_payment(
    v_bmr_w, 75000.00, current_date - 170, 'BANK', v_plan, v_admin,
    p_receipt_number => 'DEMO-RCP-0138', p_transaction_reference => 'DEMO-BANK-0138',
    p_notes => 'DEMO installments 1-25'
  );
  select id into v_dc_id from public.development_charges where bmr_id = v_bmr_w;
  perform public.record_payment(
    v_bmr_w, 24000.00, current_date - 110, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dc_id, 'amount', 24000.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0139', p_transaction_reference => 'DEMO-BANK-0139',
    p_notes => 'DEMO road development in full'
  );
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr_w and charge_type = 'REGISTRATION_FEE';
  perform public.record_payment(
    v_bmr_w, 9500.00, current_date - 12, 'BANK',
    jsonb_build_array(jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc_id, 'amount', 9500.00, 'bmr_property_id', null)),
    v_admin, p_receipt_number => 'DEMO-RCP-0140', p_transaction_reference => 'DEMO-BANK-0140',
    p_notes => 'DEMO registration fee in full'
  );

  -- PX1: X booking in full (CASH) — installments deliberately untouched
  -- (booked 15 days ago -> upcoming payments scenario).
  perform public.record_payment(
    v_bmr_x, 35000.00, current_date - 13, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'BOOKING', 'target_id', v_bp_x408, 'amount', 35000.00, 'bmr_property_id', v_bp_x408)),
    v_admin, p_receipt_number => 'DEMO-RCP-0141',
    p_notes => 'DEMO booking money in full'
  );

  ---------------------------------------------------------------------------
  -- 8. REFUND + CANCELLATION — BMR N (refund-then-cancel path of migration
  --    00057): cancel_bmr refuses while refundable customer money remains, so
  --    the booking payment is refunded IN FULL first (reversing its
  --    allocation), and only then is the BMR cancelled. Covers: processed
  --    refund (whole-allocation reversal) + terminal CANCELLED BMR.
  ---------------------------------------------------------------------------
  v_pay := (select id from public.payments where bmr_id = v_bmr_n and receipt_number = 'DEMO-RCP-0114');
  perform public.refund_payment(
    v_bmr_n, v_pay, 15000.00, current_date - 5, 'MOBILE_BANKING',
    'DEMO: customer withdrew — booking money refunded in full', v_admin,
    array(
      select a.id from public.payment_allocations a
       where a.payment_id = v_pay and a.status = 'ACTIVE'
    ),
    v_admin, p_mobile_banking_provider => 'Nagad',
    p_transaction_reference => 'DEMO-REF-0201'
  );
  perform public.cancel_bmr(v_bmr_n, 'DEMO: customer withdrew after refund', v_admin);

  ---------------------------------------------------------------------------
  -- 9. FULL PAYMENT BEFORE REGISTRATION (5) — migration 00055 requires the
  --    authoritative v_bmr_ledger balance to be exactly zero before a deed
  --    can be recorded, so BMRs K, O, Q, U and W are settled here through
  --    the canonical early_settlement RPC (the same pre-registration path
  --    demo_seed.sql uses for its outstanding BMRs). The amount mirrors
  --    early_settlement's own remaining-balance computation (booking +
  --    installments + development + registration, minus discounts), which
  --    the RPC validates against its own figure; no installment, payment,
  --    cache or ledger value is ever hand-written.
  ---------------------------------------------------------------------------
  -- SK: K's installments 21-50 remain after PK1..PK4; settle the exact
  -- remaining balance so the 00055 deed guard sees a zero ledger.
  select (select coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0)
            from public.bmr_properties bp
           where bp.bmr_id = v_bmr_k and bp.status = 'ACTIVE')
       + (select coalesce(sum(i.amount - i.paid_amount), 0)
            from public.installments i
           where i.bmr_id = v_bmr_k and i.status = 'ACTIVE')
       + (select coalesce(sum(dc.amount_due - dc.paid_amount), 0)
            from public.development_charges dc
           where dc.bmr_id = v_bmr_k and dc.status = 'ACTIVE')
       + (select coalesce(sum(rc.amount - rc.paid_amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_k and rc.status = 'ACTIVE'
             and rc.charge_type <> 'ADJUSTMENT_DISCOUNT')
       - (select coalesce(sum(rc.amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_k and rc.status = 'ACTIVE'
             and rc.charge_type = 'ADJUSTMENT_DISCOUNT')
    into v_rem;
  perform public.early_settlement(v_bmr_k, v_rem, current_date - 25, 'BANK', v_admin,
    'DEMO: full settlement required before land registration');

  -- SO: O's installments 31-50 remain after PO1..PO4; settle the exact
  -- remaining balance so the 00055 deed guard sees a zero ledger.
  select (select coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0)
            from public.bmr_properties bp
           where bp.bmr_id = v_bmr_o and bp.status = 'ACTIVE')
       + (select coalesce(sum(i.amount - i.paid_amount), 0)
            from public.installments i
           where i.bmr_id = v_bmr_o and i.status = 'ACTIVE')
       + (select coalesce(sum(dc.amount_due - dc.paid_amount), 0)
            from public.development_charges dc
           where dc.bmr_id = v_bmr_o and dc.status = 'ACTIVE')
       + (select coalesce(sum(rc.amount - rc.paid_amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_o and rc.status = 'ACTIVE'
             and rc.charge_type <> 'ADJUSTMENT_DISCOUNT')
       - (select coalesce(sum(rc.amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_o and rc.status = 'ACTIVE'
             and rc.charge_type = 'ADJUSTMENT_DISCOUNT')
    into v_rem;
  perform public.early_settlement(v_bmr_o, v_rem, current_date - 12, 'BANK', v_admin,
    'DEMO: full settlement required before land registration');

  -- SQ: Q's installments 41-50 remain after PQ1..PQ4; settle the exact
  -- remaining balance so the 00055 deed guard sees a zero ledger.
  select (select coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0)
            from public.bmr_properties bp
           where bp.bmr_id = v_bmr_q and bp.status = 'ACTIVE')
       + (select coalesce(sum(i.amount - i.paid_amount), 0)
            from public.installments i
           where i.bmr_id = v_bmr_q and i.status = 'ACTIVE')
       + (select coalesce(sum(dc.amount_due - dc.paid_amount), 0)
            from public.development_charges dc
           where dc.bmr_id = v_bmr_q and dc.status = 'ACTIVE')
       + (select coalesce(sum(rc.amount - rc.paid_amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_q and rc.status = 'ACTIVE'
             and rc.charge_type <> 'ADJUSTMENT_DISCOUNT')
       - (select coalesce(sum(rc.amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_q and rc.status = 'ACTIVE'
             and rc.charge_type = 'ADJUSTMENT_DISCOUNT')
    into v_rem;
  perform public.early_settlement(v_bmr_q, v_rem, current_date - 30, 'BANK', v_admin,
    'DEMO: full settlement required before land registration');

  -- SU: U's installments 33-50 remain after PU1; settle the exact
  -- remaining balance so the 00055 deed guard sees a zero ledger.
  select (select coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0)
            from public.bmr_properties bp
           where bp.bmr_id = v_bmr_u and bp.status = 'ACTIVE')
       + (select coalesce(sum(i.amount - i.paid_amount), 0)
            from public.installments i
           where i.bmr_id = v_bmr_u and i.status = 'ACTIVE')
       + (select coalesce(sum(dc.amount_due - dc.paid_amount), 0)
            from public.development_charges dc
           where dc.bmr_id = v_bmr_u and dc.status = 'ACTIVE')
       + (select coalesce(sum(rc.amount - rc.paid_amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_u and rc.status = 'ACTIVE'
             and rc.charge_type <> 'ADJUSTMENT_DISCOUNT')
       - (select coalesce(sum(rc.amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_u and rc.status = 'ACTIVE'
             and rc.charge_type = 'ADJUSTMENT_DISCOUNT')
    into v_rem;
  perform public.early_settlement(v_bmr_u, v_rem, current_date - 15, 'BANK', v_admin,
    'DEMO: full settlement required before land registration');

  -- SW: W's installments 26-50 remain after PW1..PW4; settle the exact
  -- remaining balance so the 00055 deed guard sees a zero ledger.
  select (select coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0)
            from public.bmr_properties bp
           where bp.bmr_id = v_bmr_w and bp.status = 'ACTIVE')
       + (select coalesce(sum(i.amount - i.paid_amount), 0)
            from public.installments i
           where i.bmr_id = v_bmr_w and i.status = 'ACTIVE')
       + (select coalesce(sum(dc.amount_due - dc.paid_amount), 0)
            from public.development_charges dc
           where dc.bmr_id = v_bmr_w and dc.status = 'ACTIVE')
       + (select coalesce(sum(rc.amount - rc.paid_amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_w and rc.status = 'ACTIVE'
             and rc.charge_type <> 'ADJUSTMENT_DISCOUNT')
       - (select coalesce(sum(rc.amount), 0)
            from public.registration_charges rc
           where rc.bmr_id = v_bmr_w and rc.status = 'ACTIVE'
             and rc.charge_type = 'ADJUSTMENT_DISCOUNT')
    into v_rem;
  perform public.early_settlement(v_bmr_w, v_rem, current_date - 8, 'BANK', v_admin,
    'DEMO: full settlement required before land registration');

  ---------------------------------------------------------------------------
  -- 10. LAND REGISTRATIONS (5) — status-less legal-fact records for the five
  --    fully-settled expansion BMRs (K, O, Q, U, W; the base seed already
  --    covers 3 -> 8 total). Eligibility (00055: authoritative v_bmr_ledger
  --    balance exactly zero) is enforced by the trg_land_registrations_
  --    payment_guard trigger on this insert. Legal fields are immutable after
  --    creation; no status values are invented. Synthetic deed PDFs referenced
  --    by document_storage_key are uploaded by demo_documents.ps1.
  ---------------------------------------------------------------------------
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, document_storage_key, document_file_name,
     document_file_size, document_mime_type, notes, registered_by, owner_id)
  values
    ('DEMO-DEED-2026-0004', current_date - 20, v_bmr_k, 'Farhan Siddique',       'DEMO Land Development Ltd.',
     2.50, 'Katha', v_admin || '/' || v_bmr_k || '/DEMO-Land-Registration-2004.pdf', 'DEMO-Land-Registration-2004.pdf',
     2148, 'application/pdf', 'DEMO synthetic deed (settled BMR K, Meridian Heights).', v_admin, v_admin),
    ('DEMO-DEED-2026-0005', current_date - 8,  v_bmr_o, 'Tania Akther',          'DEMO Land Development Ltd.',
     2.50, 'Katha', v_admin || '/' || v_bmr_o || '/DEMO-Land-Registration-2005.pdf', 'DEMO-Land-Registration-2005.pdf',
     2148, 'application/pdf', 'DEMO synthetic deed (settled BMR O, Meridian Heights).', v_admin, v_admin),
    ('DEMO-DEED-2026-0006', current_date - 25, v_bmr_q, 'Mahmuda Khatun',        'DEMO Land Development Ltd.',
     3.20, 'Katha', v_admin || '/' || v_bmr_q || '/DEMO-Land-Registration-2006.pdf', 'DEMO-Land-Registration-2006.pdf',
     2148, 'application/pdf', 'DEMO synthetic deed (settled BMR Q, River View Residency).', v_admin, v_admin),
    ('DEMO-DEED-2026-0007', current_date - 10, v_bmr_u, 'Jashim Uddin Talukder', 'DEMO Land Development Ltd.',
     2.50, 'Katha', v_admin || '/' || v_bmr_u || '/DEMO-Land-Registration-2007.pdf', 'DEMO-Land-Registration-2007.pdf',
     2148, 'application/pdf', 'DEMO synthetic deed (settled BMR U, Meridian Heights).', v_admin, v_admin),
    ('DEMO-DEED-2026-0008', current_date - 3,  v_bmr_w, 'Mizanur Rahman Mollah', 'DEMO Land Development Ltd.',
     3.00, 'Katha', v_admin || '/' || v_bmr_w || '/DEMO-Land-Registration-2008.pdf', 'DEMO-Land-Registration-2008.pdf',
     2148, 'application/pdf', 'DEMO synthetic deed (settled BMR W, River View Residency).', v_admin, v_admin);

end
$demo_expansion$;

commit;
