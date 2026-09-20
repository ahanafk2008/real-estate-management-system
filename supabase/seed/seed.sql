-- Development seed data — CLEARLY FAKE records only. Never used in production.
--
-- Uses the real financial functions so the BMR numbers come from
-- bmr_number_seq (100, 101, ...). Idempotent: safe to re-run.
--
-- Note: crypt()/gen_salt() come from the pgcrypto extension (migration 00001).
--
-- Safety gate: this seed only runs when the database GUC `app.environment`
-- is set to `development`. Production deploys must NOT set it. The guard
-- is a DO block that raises immediately and aborts the transaction; no
-- fake data is written.
-- For local development, explicitly set the environment to development.
do $$
begin
  if coalesce(current_setting('app.environment', true), 'production') <> 'development' then
    raise exception 'seed blocked: app.environment is not ''development'' (current=%)', current_setting('app.environment', true);
  end if;
end $$;

begin;

-- Bind the session to the seeded admin profile so the financial functions'
-- auth.uid() check passes (they refuse to run with a mismatched/absent actor).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);

-- ---------------------------------------------------------------------------
-- Fake auth users (development only). On Supabase these rows live in the auth
-- schema; a minimal insert is sufficient here.
-- ---------------------------------------------------------------------------
insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000001', 'admin@rems-dev.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Dev Admin"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000002', 'staff@rems-dev.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Dev Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Fake staff profiles
-- ---------------------------------------------------------------------------
-- The on_auth_user_created trigger (migrations 00026 + 00062) auto-creates
-- profiles; new signups default to role=STAFF (00062). Use ON CONFLICT DO
-- UPDATE to ensure the correct role (ADMIN/STAFF) is set here.
insert into public.profiles (id, full_name, role, phone, is_active)
values
  ('00000000-0000-0000-0000-000000000001', 'Dev Admin', 'ADMIN', '01700000001', true),
  ('00000000-0000-0000-0000-000000000002', 'Dev Staff', 'STAFF', '01700000002', true)
on conflict (id) do update set
  full_name = excluded.full_name,
  role = excluded.role,
  phone = excluded.phone,
  is_active = excluded.is_active;

-- ---------------------------------------------------------------------------
-- Company bootstrap (Batch 4S, mirrors 00066).
--
-- The deployment is a single shared company. Migration 00066 assigns every
-- profile that already existed when it ran; on a FRESH database (db reset,
-- throwaway test container) no profiles exist at migration time, so the
-- bootstrap here provides the same assignment: one company, every profile a
-- member. Idempotent.
-- ---------------------------------------------------------------------------
do $$
declare
  v_org uuid;
begin
  if not exists (select 1 from public.organizations) then
    insert into public.organizations (name) values ('Main Company')
    returning id into v_org;
    raise notice 'seed: bootstrap company created (%)', v_org;
  end if;

  update public.profiles p
     set company_id = (select id from public.organizations order by created_at limit 1)
   where p.company_id is null;

  if exists (select 1 from public.profiles where company_id is null) then
    raise exception 'seed: company bootstrap incomplete';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Fake project
-- ---------------------------------------------------------------------------
insert into public.projects (id, name, location, status, owner_id)
values ('00000000-0000-0000-0000-000000000100', 'Fake Alpha Residential', 'Dhaka (fake)', 'ACTIVE', '00000000-0000-0000-0000-000000000001')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Fake customers
-- ---------------------------------------------------------------------------
insert into public.customers (id, full_name, father_name, phone, email, nid, address, status, owner_id)
values
  ('00000000-0000-0000-0000-000000000200', 'Asif Rahman (fake)', 'Kamal Rahman', '01710000001', 'asif.fake@example.test', '19901234567', 'Dhanmondi (fake)', 'ACTIVE', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000201', 'Fatema Begum (fake)', 'Abdul Karim', '01820000001', 'fatema.fake@example.test', '19919876543', 'Mirpur (fake)', 'ACTIVE', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000202', 'Rahim Uddin (fake)', 'Mofiz Uddin', '01930000001', 'rahim.fake@example.test', '19861234599', 'Uttara (fake)', 'ACTIVE', '00000000-0000-0000-0000-000000000001')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Fake plots
-- ---------------------------------------------------------------------------
insert into public.properties (id, project_id, plot_number, size, size_unit, price, status, owner_id)
values
  ('00000000-0000-0000-0000-000000000300', '00000000-0000-0000-0000-000000000100', '101', 5, 'katha', 500000, 'AVAILABLE', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000301', '00000000-0000-0000-0000-000000000100', '102', 5, 'katha', 500000, 'AVAILABLE', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000302', '00000000-0000-0000-0000-000000000100', '103', 4, 'katha', 420000, 'AVAILABLE', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000303', '00000000-0000-0000-0000-000000000100', '104', 4, 'katha', 420000, 'AVAILABLE', '00000000-0000-0000-0000-000000000001')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Fake BMRs + schedules + plot links + payments (only on a fresh database)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_project uuid := '00000000-0000-0000-0000-000000000100';
  v_c1 uuid := '00000000-0000-0000-0000-000000000200';
  v_c2 uuid := '00000000-0000-0000-0000-000000000201';
  v_bmr1 uuid;
  v_bmr2 uuid;
  v_bp101 uuid;
  v_bp102 uuid;
  v_bp103 uuid;
  v_d1 uuid;
  v_d2 uuid;
  v_i1 uuid; v_i2 uuid; v_i3 uuid; v_i4 uuid;
begin
  if exists (select 1 from public.bmr_accounts) then
    raise notice 'seed: bmr_accounts already populated; skipping fake BMR creation';
    return;
  end if;

  -- BMR 100 (sequence), two plots, shared 50-installment schedule (REQ 1).
  -- create_bmr now creates the BMR AND its 50-installment schedule atomically.
  v_bmr1 := public.create_bmr(v_c1, v_project, 2800.00, v_admin);
  v_bp101 := public.link_plot_to_bmr(v_bmr1, '00000000-0000-0000-0000-000000000300', current_date, 50000.00, v_admin);
  v_bp102 := public.link_plot_to_bmr(v_bmr1, '00000000-0000-0000-0000-000000000301', current_date, 50000.00, v_admin);

  -- fake development charges (REQ 3)
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr1, v_bp101, 'Road development (fake)', 20000.00, 0, 'ACTIVE')
  returning id into v_d1;
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr1, null, 'WASA line (fake)', 10000.00, 0, 'ACTIVE')
  returning id into v_d2;

  -- fake payment: one payment across two plots (REQ 9 shape)
  perform public.record_payment(
    v_bmr1, 40000.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp101, 'amount', 20000.00, 'bmr_property_id', v_bp101),
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp102, 'amount', 20000.00, 'bmr_property_id', v_bp102)
    ),
    v_admin, p_notes => 'fake multi-plot booking payment'
  );

  -- fake payment: installments 1..3
  select id into v_i1 from public.installments where bmr_id = v_bmr1 and installment_no = 1;
  select id into v_i2 from public.installments where bmr_id = v_bmr1 and installment_no = 2;
  select id into v_i3 from public.installments where bmr_id = v_bmr1 and installment_no = 3;
  perform public.record_payment(
    v_bmr1, 8400.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i1, 'amount', 2800.00, 'bmr_property_id', null),
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i2, 'amount', 2800.00, 'bmr_property_id', null),
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i3, 'amount', 2800.00, 'bmr_property_id', null)
    ),
    v_admin, p_notes => 'fake installments 1-3'
  );

  -- fake cheque payment: installment 4
  select id into v_i4 from public.installments where bmr_id = v_bmr1 and installment_no = 4;
  perform public.record_payment(
    v_bmr1, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i4, 'amount', 2800.00, 'bmr_property_id', null)
    ),
    v_admin, p_cheque_number => 'CHQ-0001', p_bank_name => 'Fake Bank', p_notes => 'fake cheque'
  );

  -- BMR 101 (sequence), one plot
  v_bmr2 := public.create_bmr(v_c2, v_project, 2800.00, v_admin);
  v_bp103 := public.link_plot_to_bmr(v_bmr2, '00000000-0000-0000-0000-000000000302', current_date, 50000.00, v_admin);
end $$;

commit;
