-- Development seed data — CLEARLY FAKE records only. Never used in production.
--
-- Uses the real financial functions so the BMR numbers come from
-- bmr_number_seq (100, 101, ...). Idempotent: safe to re-run.
--
-- Note: crypt()/gen_salt() come from the pgcrypto extension (migration 00001).
--
-- ORDER CONTRACT (unchanged, documented for Batch 12): THIS FILE IS THE FIRST
-- SEED SCRIPT. It creates the deployment company, the two dev accounts and the
-- base 'Fake Alpha' business data. supabase/seed/demo_seed.sql runs AFTER it
-- and depends on both (it inserts its DEMO rows through the financial RPCs as
-- the seeded dev admin). The BMR block below intentionally skips when
-- bmr_accounts is already populated, which is what makes a repeat run of this
-- file (and therefore of the demo seed on top of it) safe — that guard is
-- unchanged and must stay with this file's ordering contract.
--
-- 00075 INTERACTION (Batch 12 reconciliation — read before editing):
--   The auth.users inserts below are ordinary inserts, so the AFTER INSERT
--   trigger public.handle_new_user() (00026 -> 00062 -> 00075) FIRES DURING
--   THIS SEED. Since 00075 that trigger does not attach a new account to an
--   existing company: it PROVISIONS A BRAND-NEW PRIVATE COMPANY
--   ("<full name>'s Workspace") and makes the account its ADMIN, atomically.
--   Consequences the seed must therefore live with:
--     * the two seeded accounts arrive ALREADY company-bound — each to its OWN
--       private signup workspace — before any seed SQL runs;
--     * a "create a company only when public.organizations is empty" bootstrap
--       can never fire, because the trigger has already inserted two rows;
--     * the demo business rows would inherit a PRIVATE signup workspace through
--       the company_id default (public.current_company_id()).
--   The seed therefore RECONCILES the demo accounts explicitly instead of
--   relying on table emptiness: it selects/creates the deployment company
--   'Main Company' BY NAME and re-assigns the two seeded profiles
--   (...0001 ADMIN, ...0002 STAFF) to it through the trusted seed/operator
--   channel (the seed runs as the table owner, which is exactly the privileged
--   membership path 00066 / 00069 / 00073 document as trusted infrastructure).
--   This is a SEED-ONLY reconciliation: production signup semantics (00075),
--   provision_own_company(), RLS and every RPC are untouched, and the private
--   "...'s Workspace" organizations the trigger created are deliberately left
--   in place (empty, harmless, and a faithful record of what the trigger did).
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
-- Deployment company provisioning (Batch 12; replaces the pre-4X "insert a
-- company only when public.organizations is empty" bootstrap, which is DEAD
-- under 00075 — see the 00075 INTERACTION note in the header).
--
-- Deterministic and name-keyed:
--   * the deployment company is selected BY NAME ('Main Company') and created
--     only when no such organization exists;
--   * NO created_at ordering is used anywhere. Every organization this
--     transaction creates shares one transaction-stable now(), so
--     "order by created_at limit 1" is ambiguous and could select a private
--     00075 signup workspace instead of the deployment company. Ties on a
--     duplicated name are broken by id, which is stable across re-runs;
--   * the two SEEDED profiles are re-assigned explicitly by id. No other
--     profile, and no other user/company relationship, is touched — the old
--     "assign every company-less profile" statement is deliberately dropped
--     because it could bind an unrelated account to a company the seed knows
--     nothing about;
--   * idempotent: a repeat run reuses the same 'Main Company' row, keeps the
--     two seeded profiles in it and creates no duplicate;
--   * the private "...'s Workspace" companies created by 00075 are NOT deleted
--     or modified. They stay empty, and both root-table FKs keep their
--     existing (restrict) behaviour.
--
-- Roles and is_active are NOT touched here: the profile upsert above owns them
-- (Dev Admin = ADMIN, Dev Staff = STAFF, both is_active = true) and runs after
-- the auth.users insert that fires handle_new_user(), so the seeded roles are
-- already correct by the time this block executes.
--
-- Business rows later in this file keep inheriting the company through the
-- column default public.current_company_id(), which resolves the session's
-- JWT sub (...0001, bound above) to this organization.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_org   uuid;
  v_dupes int;
begin
  select id into v_org
    from public.organizations
   where name = 'Main Company'
   order by id
   limit 1;

  select count(*) into v_dupes from public.organizations where name = 'Main Company';
  if v_dupes > 1 then
    -- Fail closed: "exactly one usable Main Company" is an invariant, not a
    -- preference. Duplicated names are a manual data problem the seed cannot
    -- resolve on the caller's behalf, and several trusted helpers (batch4x /
    -- batch4z / staff-operations test fixtures) resolve the deployment company
    -- with an unguarded scalar subquery that would error on >1 row anyway.
    raise exception 'seed: % organizations are named ''Main Company''; the deployment company must be unique - resolve the duplicates manually before seeding', v_dupes;
  end if;

  if v_org is null then
    insert into public.organizations (name, is_active)
    values ('Main Company', true)
    returning id into v_org;
    raise notice 'seed: deployment company created (%)', v_org;
  else
    raise notice 'seed: deployment company reused (%)', v_org;
  end if;

  -- Explicit, name-keyed binding of the two seeded demo accounts.
  update public.profiles
     set company_id = v_org
   where id in (v_admin, v_staff)
     and company_id is distinct from v_org;

  -- Final assertion, scoped to the profiles THIS seed provisions: a seeded
  -- account must never end up company-less (a company-less profile is
  -- fail-closed and would see none of the seeded business data).
  if exists (
    select 1 from public.profiles
     where id in (v_admin, v_staff)
       and company_id is null
  ) then
    raise exception 'seed: deployment company provisioning incomplete for the seeded profiles';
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
--
-- ORDER CONTRACT: this block runs LAST in this file because the financial RPCs
-- below need the company-bound admin session plus the project/plots/customers
-- above. The empty-table guard is deliberate (see the file header): on any
-- database that already has BMRs — a re-run, or a demo/tranche-1 database —
-- the whole block skips instead of duplicating schedules and payments.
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
