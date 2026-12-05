-- company_staff_normal_operations_test.sql — Batch 4T regression suite (00070).
--
-- Executable contract for the 4T permission model, in the established harness
-- style: runs as the instance superuser in ONE transaction that ROLLS BACK;
-- `set role authenticated` + the auth.uid() GUC shim emulates exactly what
-- PostgREST does; SECURITY INVOKER scenario functions make every probe run
-- under the downgraded role, so RLS predicates, the definer RPC gates and the
-- trigger guards all apply exactly as they do in production.
--
-- Covers:
--   * STAFF = full NORMAL company operator: create/edit customer, create BMR,
--     link plot, generate installments, record payment, development +
--     registration charges, booking-money correction, installment schedule
--     edit, BMR financial correction, early settlement, land registration.
--   * STAFF NEVER destructive: every cancel / refund / reverse / void / remove
--     RPC is rejected by require_admin(), every direct DELETE is filtered by
--     the 4T *_delete_admin policies, and soft delete / restore / lifecycle
--     flips are rejected by the 4T trigger guards.
--   * shared company: Rahim (STAFF) creates -> Nadia (STAFF, same company)
--     opens and edits -> ADMIN manages the very same records.
--   * cross-company: Company B reads and mutates NOTHING of Company A (table
--     or RPC), Company A reads nothing of Company B.
--   * existing security: actor identity stays auth.uid(), forged actor /
--     owner_id / company_id are rejected, role + company self-escalation is
--     rejected, the MFA marker guard is intact, and the retired
--     transfer_ownership workflow has no EXECUTE grant.
--
-- Usage:
--   psql -v ON_ERROR_STOP=1 -f company_staff_normal_operations_test.sql

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

-- Bind the session to the seeded admin profile first (fixtures are staged by
-- the superuser, exactly like an operator provisioning a deployment).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

create temp table test_results (
  id      serial primary key,
  test_no int,
  name    text,
  passed  boolean,
  detail  text
);

-- SECURITY DEFINER: writes to the superuser-owned temp table as postgres, so
-- no pg_temp CREATE is needed under the downgraded role.
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

grant select on test_results to authenticated;

-- Emulate Supabase's default table grants; RLS is what actually filters.
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
grant usage on schema auth to authenticated;

-- Production ACL re-application. The blanket grants above mirror Supabase's
-- default table grants, but the migration chain deliberately REVOKED direct
-- DML from `authenticated` afterwards (00044 payments, 00046 refunds +
-- refund_allocations, 00048/4T payment_allocations + refund_allocations,
-- 00053 v_profile_directory, 00059 installments / development_charges /
-- registration_charges, 00066 organizations). Re-apply that final ACL here so
-- the suite exercises the production privilege state.
revoke insert, update, delete on public.payments from authenticated;
revoke insert, update, delete on public.refunds from authenticated;
revoke insert, update, delete on public.refund_allocations from authenticated;
revoke insert, update, delete on public.payment_allocations from authenticated;
revoke insert, update, delete on public.installments from authenticated;
revoke insert, update, delete on public.development_charges from authenticated;
revoke insert, update, delete on public.registration_charges from authenticated;
revoke insert, update, delete, truncate on public.v_profile_directory from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.organizations from authenticated;

-- Counts rows of a query as the CURRENT (downgraded) role; returns -1 when the
-- query is blocked. SECURITY INVOKER on purpose.
create or replace function public.sno_count(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

-- Definer-scoped variant: counts as the table owner so the existence proof is
-- not itself filtered by the STAFF-visible RLS surface (needed for trash rows,
-- which STAFF cannot read by design).
create or replace function public.sno_count_definer(p_sql text)
returns int language plpgsql security definer set search_path = public as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

-- "Did the authorization layer refuse this?" — the pre-4T ADMIN wall, an
-- absent session, an inactive/nonexistent actor and a company-less actor are
-- the only refusals that prove a gate fired. Business-rule errors are NOT
-- authorization refusals, which is what makes the reachability asserts below
-- meaningful.
create or replace function public.sno_auth_blocked(p_msg text)
returns boolean language sql immutable as $$
  select p_msg like '%does not have ADMIN role%'
      or p_msg like '%no authenticated session%'
      or p_msg like '%is not an active staff member%'
      or p_msg like '%is not a member of any company%'
$$;

-- Runs one probe statement under the CURRENT (downgraded) role and returns the
-- error message, or NULL when the statement succeeded. SECURITY INVOKER on
-- purpose: the probe must be authorized exactly like a PostgREST call.
create or replace function public.sno_try(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
-- ---------------------------------------------------------------------------
-- Fixtures (superuser): the second STAFF member of the deployment company
-- (Nadia), a second company (Company B) with its own STAFF and ADMIN, and a
-- company-less user (fresh signup after two companies exist -> fail-closed).
--
-- Order/method mirror production as of 00075: a public signup auto-provisions
-- a BRAND-NEW personal workspace and makes the signup its ADMIN (Section 5
-- Case B; 00073's company-less STAFF signup is superseded). Nadia therefore
-- starts as ADMIN of her own empty workspace, and the operator — the
-- trusted-infrastructure channel that also provisions Company B's members
-- below — moves her into the deployment company as STAFF. That is the ONLY
-- way to join an EXISTING company today: the invite/join product surface does
-- not exist yet (Batch 4X, documented in tests/batch4x/REPORT.md), so
-- self-service membership is limited to creating a brand-new company via
-- public.bootstrap_company().
-- ---------------------------------------------------------------------------
insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-5555-5555-555555555501', 'nadia.staff@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Nadia STAFF"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

-- Nadia's signup made her ADMIN of her own auto-provisioned workspace (00075
-- Case B). The operator moves her into the deployment company as STAFF — the
-- only path into an EXISTING company today.
update public.profiles
   set company_id = (select company_id from public.profiles where id = '00000000-0000-0000-0000-000000000001'),
       role = 'STAFF'
 where id = '55555555-5555-5555-5555-555555555501';

insert into public.organizations (name) values ('Staff Ops Company B');

insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-5555-5555-555555555502', 'b.staff@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Company B STAFF"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-5555-5555-555555555503', 'b.admin@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Company B ADMIN"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-5555-5555-555555555504', 'no.company@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Companyless STAFF"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

-- The fresh-signup fixture must exercise the fail-closed company-less state.
-- 00075 Case B auto-provisions a personal workspace for every public signup,
-- so the operator detaches this account from it before the scenario runs. (The
-- empty workspace row is harmless: no business data is created in it.)
update public.profiles
   set company_id = null, role = 'STAFF'
 where id = '55555555-5555-5555-5555-555555555504';

-- Company membership/role changes are the operator/service-role path (00069:
-- only trusted infrastructure or an ADMIN may change them).
update public.profiles
   set role = 'STAFF', company_id = (select id from public.organizations where name = 'Staff Ops Company B')
 where id = '55555555-5555-5555-5555-555555555502';
update public.profiles
   set role = 'ADMIN', company_id = (select id from public.organizations where name = 'Staff Ops Company B')
 where id = '55555555-5555-5555-5555-555555555503';

-- A customer owned by Company B (created by its ADMIN) so Company A has
-- something it must never see or touch.
insert into public.customers (id, full_name, phone, nid, status, owner_id, company_id)
values ('55555555-5555-5555-5555-5555555555b1', 'Company B Customer', '01711111111', 'B-NID-1', 'ACTIVE',
        '55555555-5555-5555-5555-555555555503', (select id from public.organizations where name = 'Staff Ops Company B'))
on conflict (id) do nothing;

-- A soft-deleted customer + its trash entry (created by the operator) so the
-- STAFF's restore/purge attempts hit a real trash row, and the ADMIN's own
-- trash authority can be proven.
insert into public.customers (id, full_name, phone, nid, status, owner_id, company_id, deleted_at, deleted_by)
values ('66666666-6666-6666-6666-6666666666f1', '4T Trashed Customer', '01790000003', 'A-NID-4T-T', 'ARCHIVED',
        '00000000-0000-0000-0000-000000000001', (select id from public.organizations where name = 'Main Company'),
        now(), '00000000-0000-0000-0000-000000000001')
on conflict (id) do nothing;

insert into public.deleted_records (id, entity_type, entity_id, restore_payload, deleted_by, owner_id)
values ('66666666-6666-6666-6666-6666666666f2', 'customers', '66666666-6666-6666-6666-6666666666f1',
        '{"id":"66666666-6666-6666-6666-6666666666f1","full_name":"4T Trashed Customer","status":"ACTIVE"}'::jsonb,
        '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001')
on conflict (id) do nothing;

-- Three free plots of the deployment company for the 4T flows (the seeded plots
-- are already linked to BMR 100/101).
insert into public.properties (id, project_id, plot_number, size, size_unit, price, status, owner_id)
values
  ('66666666-6666-6666-6666-666666666601', '00000000-0000-0000-0000-000000000100', 'SNO-201', 5, 'katha', 500000, 'AVAILABLE', '00000000-0000-0000-0000-000000000001'),
  ('66666666-6666-6666-6666-666666666602', '00000000-0000-0000-0000-000000000100', 'SNO-202', 5, 'katha', 500000, 'AVAILABLE', '00000000-0000-0000-0000-000000000001'),
  ('66666666-6666-6666-6666-666666666603', '00000000-0000-0000-0000-000000000100', 'SNO-203', 5, 'katha', 500000, 'AVAILABLE', '00000000-0000-0000-0000-000000000001')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Definer resolvers: they let the downgraded session reference rows it may not
-- be allowed to see, so every denial below comes from the boundary itself and
-- never from an "invisible row" artifact.
-- ---------------------------------------------------------------------------
create or replace function public.sno_org_a_id() returns uuid
language sql stable security definer set search_path = public as $$ select id from public.organizations where name = 'Main Company' $$;

create or replace function public.sno_org_b_id() returns uuid
language sql stable security definer set search_path = public as $$ select id from public.organizations where name = 'Staff Ops Company B' $$;

create or replace function public.sno_admin_id() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
create or replace function public.sno_staff_id() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-000000000002'::uuid $$;
create or replace function public.sno_nadia_id() returns uuid language sql immutable as $$ select '55555555-5555-5555-5555-555555555501'::uuid $$;
create or replace function public.sno_b_staff_id() returns uuid language sql immutable as $$ select '55555555-5555-5555-5555-555555555502'::uuid $$;
create or replace function public.sno_b_admin_id() returns uuid language sql immutable as $$ select '55555555-5555-5555-5555-555555555503'::uuid $$;
create or replace function public.sno_companyless_id() returns uuid language sql immutable as $$ select '55555555-5555-5555-5555-555555555504'::uuid $$;

create or replace function public.sno_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.customers where full_name = 'STAFF 4T Customer'
$$;

create or replace function public.sno_nadia_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.customers where full_name = 'Nadia 4T Customer'
$$;

create or replace function public.sno_bmr_id() returns uuid
language sql stable security definer set search_path = public as $$
  select b.id from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'STAFF 4T Customer' and b.status <> 'CANCELLED'
   order by b.bmr_number limit 1
$$;

create or replace function public.sno_bmr2_id() returns uuid
language sql stable security definer set search_path = public as $$
  select b.id from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'STAFF 4T Settled Customer' and b.status <> 'CANCELLED'
   order by b.bmr_number limit 1
$$;

create or replace function public.sno_nadia_bmr_id() returns uuid
language sql stable security definer set search_path = public as $$
  select b.id from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Nadia 4T Customer' and b.status <> 'CANCELLED'
   order by b.bmr_number limit 1
$$;

-- Ledger snapshot for correct_bmr_financials: the STAFF calls the RPC with the
-- authoritative values (the RPC itself runs as the downgraded actor).
create or replace function public.sno_ledger_args(p_bmr uuid) returns numeric[]
language sql stable security definer set search_path = public as $$
  select array[booking_money_payable, booking_money_paid, installments_payable, installments_paid,
               dev_charges_payable, dev_charges_paid, reg_charges_payable, reg_charges_paid,
               total_payable, total_paid]
    from public.v_bmr_ledger where bmr_id = p_bmr
$$;

create or replace function public.sno_bp_id(p_bmr uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.bmr_properties where bmr_id = p_bmr order by created_at limit 1
$$;

create or replace function public.sno_dev_charge_id(p_bmr uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.development_charges where bmr_id = p_bmr and status = 'ACTIVE' order by created_at limit 1
$$;

create or replace function public.sno_reg_charge_id(p_bmr uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.registration_charges where bmr_id = p_bmr and status = 'ACTIVE' order by created_at limit 1
$$;

create or replace function public.sno_payment_id(p_bmr uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.payments where bmr_id = p_bmr and status = 'ACTIVE' order by created_at limit 1
$$;

create or replace function public.sno_land_reg_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.land_registrations where deed_number = 'SNO-DEED-001'
$$;

-- Authoritative outstanding balance for a BMR (used for a STAFF early
-- settlement with the exact remaining amount).
create or replace function public.sno_remaining(p_bmr uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select remaining from public.v_bmr_ledger where bmr_id = p_bmr
$$;

create or replace function public.sno_project_id() returns uuid
language sql stable security definer set search_path = public as $$ select id from public.projects order by id limit 1 $$;

create or replace function public.sno_property_id() returns uuid
language sql stable security definer set search_path = public as $$ select id from public.properties where plot_number = 'SNO-201' $$;

create or replace function public.sno_property_id2() returns uuid
language sql stable security definer set search_path = public as $$ select id from public.properties where plot_number = 'SNO-202' $$;

create or replace function public.sno_property_id3() returns uuid
language sql stable security definer set search_path = public as $$ select id from public.properties where plot_number = 'SNO-203' $$;

create or replace function public.sno_deleted_record_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.deleted_records where purged_at is null order by deleted_at limit 1
$$;

-- Baseline snapshot (superuser) of every business table: the destructive
-- attempts below MUST NOT remove a single row.
create temp table sno_baseline (tbl text primary key, n bigint);
do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations',
    'nominees', 'bmr_properties', 'installments', 'development_charges',
    'registration_charges', 'payments', 'payment_allocations', 'refunds',
    'refund_allocations', 'ownership_history', 'customer_documents',
    'bmr_documents', 'customer_phone_numbers', 'deleted_records'
  ]
  loop
    execute format('insert into sno_baseline (tbl, n) select %L, count(*) from public.%I', t, t);
  end loop;
end $$;

-- ===========================================================================
-- Scenario A — STAFF performs EVERY normal company operation.
-- ===========================================================================
create or replace function public.sno_scenario_staff_normal() returns void
language plpgsql as $$
declare
  v_cust uuid; v_cust2 uuid; v_land uuid; v_label text;
  v_bmr uuid; v_bmr2 uuid;
  v_bp uuid; v_bp2 uuid;
  v_i1 uuid;
  v_dev uuid; v_reg uuid; v_dev_paid uuid; v_paid_amt numeric;
  v_amt numeric; v_rem numeric; v_args numeric[];
  v_inst int; v_rows int;
  v_company uuid; v_owner uuid;
  v_status public.bmr_status;
  v_msg text;
begin
  -- A1/A2. Create a customer. The 4T BEFORE INSERT trigger stamps the actor's
  --        company and the INSERT policy keeps owner_id = auth.uid().
  insert into public.customers (full_name, phone, nid)
  values ('STAFF 4T Customer', '01790000001', 'A-NID-4T')
  returning id into v_cust;
  select company_id, owner_id into v_company, v_owner from public.customers where id = v_cust;
  perform public.t_assert(1, 'STAFF can create a customer (normal operation)', (v_cust is not null), '');
  perform public.t_assert(2, 'STAFF-created customer is stamped with the actor''s company and owner',
    (v_company = public.sno_org_a_id() and v_owner = public.sno_staff_id()),
    format('company=%s owner=%s', v_company, v_owner));

  -- A3. Edit the customer (company-scoped UPDATE policy + immutability guards).
  update public.customers set phone = '01790000009', address = '4T edit' where id = v_cust;
  get diagnostics v_rows = row_count;
  perform public.t_assert(3, 'STAFF can edit a customer (direct UPDATE)', (v_rows = 1), format('rows=%s', v_rows));

  -- A4/A5. Create the BMR through the RPC (normal operation).
  v_bmr := public.create_bmr(v_cust, public.sno_project_id(), 1000.00, null);
  select count(*) into v_inst from public.installments where bmr_id = v_bmr;
  perform public.t_assert(4, 'STAFF can create a BMR (create_bmr)', (v_bmr is not null), '');
  perform public.t_assert(5, 'STAFF-created BMR has the standard 50-installment schedule', (v_inst = 50),
    format('installments=%s', v_inst));

  -- A6. Link a plot (normal operation).
  v_bp := public.link_plot_to_bmr(v_bmr, public.sno_property_id(), current_date, 50000.00, null);
  perform public.t_assert(6, 'STAFF can link a plot to a BMR (link_plot_to_bmr)', (v_bp is not null), '');

  -- A7. Regenerate the schedule (normal operation; reachability + effect).
  begin
    perform public.generate_installments(v_bmr, null);
    v_msg := null;
  exception when others then
    v_msg := sqlerrm;
  end;
  perform public.t_assert(7, 'STAFF reaches generate_installments (no role wall)',
    (v_msg is null or not public.sno_auth_blocked(v_msg)), coalesce(v_msg, 'ok'));

  -- A8. Record a normal payment against installment #1.
  select id into v_i1 from public.installments where bmr_id = v_bmr and installment_no = 1;
  perform public.record_payment(
    v_bmr, 1000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i1, 'amount', 1000.00, 'bmr_property_id', null)),
    null, p_notes => 'sno: staff normal payment');
  select count(*) into v_inst from public.payments where bmr_id = v_bmr and status = 'ACTIVE';
  perform public.t_assert(8, 'STAFF can record a normal payment', (v_inst = 1), format('payments=%s', v_inst));

  -- A9. Allocation application is reachable for STAFF (normal operation).
  begin
    perform public.apply_allocation_plan(
      v_bmr, public.sno_payment_id(v_bmr),
      jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i1, 'amount', 1000.00, 'bmr_property_id', null)),
      1000.00, null);
    v_msg := null;
  exception when others then
    v_msg := sqlerrm;
  end;
  perform public.t_assert(9, 'STAFF reaches apply_allocation_plan (no role wall)',
    (v_msg is null or not public.sno_auth_blocked(v_msg)), coalesce(v_msg, 'ok'));

  -- A10. Development charges (normal operation). NOTE: the amount_due of a
  -- posted development charge is FROZEN by design (00011/00045 immutability
  -- guard: "charge identity and terms are immutable"; changes go through the
  -- controlled correction/cancel-and-recreate workflow). What is re-editable
  -- is the label — exactly what the suite exercises here.
  v_dev := public.create_development_charge(v_bmr, 'SNO dev charge', 5000.00, null);
  perform public.edit_development_charge(v_dev, 'SNO dev charge v2', 5000.00, 'sno: staff edit', null);
  select label, amount_due into v_label, v_amt from public.development_charges where id = v_dev;
  perform public.t_assert(10, 'STAFF can create a development charge and edit its label',
    (v_dev is not null and v_label = 'SNO dev charge v2' and v_amt = 5000.00),
    format('label=%s amount=%s', v_label, v_amt));

  -- A10b. Guard regression (00037 contract alignment): amount_due may move UP
  -- through the RPC (guard permits definitions), but never BELOW the
  -- ledger-paid amount. On a clean seed no charge carries payments, so the
  -- floor is exercised against the STAFF-created charge after a real normal
  -- STAFF payment (DEV_CHARGE allocation) gives it a paid history.
  perform public.record_payment(
    v_bmr, 1000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'DEV_CHARGE', 'target_id', v_dev,
      'amount', 1000.00, 'bmr_property_id', null)),
    null, p_notes => 'sno: dev charge payment (floor fixture)');
  select paid_amount into v_paid_amt from public.development_charges where id = v_dev;
  begin
    perform public.edit_development_charge(v_dev, 'SNO dev charge v3', v_paid_amt - 1, 'sno: below paid floor', null);
    v_msg := null;
  exception when others then
    v_msg := sqlerrm;
  end;
  perform public.t_assert(85, 'edit_development_charge cannot drop amount_due below the paid amount (RPC path)',
    (v_msg is not null and v_msg like '%below the already-paid amount%'), coalesce(v_msg, format('paid=%s', v_paid_amt)));

  begin
    update public.development_charges set amount_due = 4500.00 where id = v_dev;
    get diagnostics v_rows = row_count;
  exception when others then
    v_rows := -99; v_msg := sqlerrm;
  end;
  perform public.t_assert(86, 'direct DML on development_charges stays revoked (amount_due only via RPC)',
    (v_rows = -99), coalesce(v_msg, format('rows=%s', v_rows)));

  -- A11. Registration charges (normal operation).
  v_reg := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'SNO reg fee', 2500.00, null, null);
  perform public.edit_registration_charge(v_reg, 'REGISTRATION_FEE', 'SNO reg fee v2', 3000.00, null, 'sno: staff edit', null);
  select amount into v_amt from public.registration_charges where id = v_reg;
  perform public.t_assert(11, 'STAFF can create and edit a registration charge',
    (v_reg is not null and v_amt = 3000.00), format('amount=%s', v_amt));

-- A12. Booking-money correction (normal operation).
  begin
    perform public.edit_bmr_property_booking_money(v_bp, 60000.00, 'sno: staff booking correction', null);
    v_msg := null;
  exception when others then
    v_msg := sqlerrm;
  end;
  select booking_money_amount into v_amt from public.bmr_properties where id = v_bp;
  perform public.t_assert(12, 'STAFF can correct booking money (edit_bmr_property_booking_money)',
    (v_msg is null and v_amt = 60000.00), format('amount=%s err=%s', v_amt, coalesce(v_msg, '-')));

  -- A13. Installment schedule edit (normal operation).
  begin
    perform public.edit_installment_schedule(v_bmr, 1200.00, 'sno: staff schedule edit', null);
    v_msg := null;
  exception when others then
    v_msg := sqlerrm;
  end;
  select installment_amount into v_amt from public.bmr_accounts where id = v_bmr;
  perform public.t_assert(13, 'STAFF can edit the installment schedule',
    (v_msg is null and v_amt = 1200.00), format('amount=%s err=%s', v_amt, coalesce(v_msg, '-')));

  -- A14. BMR financial correction (normal operation): the STAFF supplies the
  --      authoritative ledger values and the RPC runs as the STAFF actor.
  v_args := public.sno_ledger_args(v_bmr);
  begin
    perform public.correct_bmr_financials(
      v_bmr, v_args[1], v_args[2], v_args[3], v_args[4], v_args[5], v_args[6],
      v_args[7], v_args[8], v_args[9], v_args[10], 'sno: staff financial correction', null);
    v_msg := null;
  exception when others then
    v_msg := sqlerrm;
  end;
  perform public.t_assert(14, 'STAFF can run a BMR financial correction (authorization gate passed)',
    (v_msg is null or not public.sno_auth_blocked(v_msg)), coalesce(v_msg, 'correction applied'));

  -- A15-A18. A second customer/BMR: link -> early/full settlement -> land
  --           registration, all performed by the STAFF.
  insert into public.customers (full_name, phone, nid)
  values ('STAFF 4T Settled Customer', '01790000002', 'A-NID-4T-2')
  returning id into v_cust2;
  v_bmr2 := public.create_bmr(v_cust2, public.sno_project_id(), 1000.00, null);
  v_bp2 := public.link_plot_to_bmr(v_bmr2, public.sno_property_id2(), current_date, 5000.00, null);
  v_rem := public.sno_remaining(v_bmr2);
  perform public.early_settlement(v_bmr2, v_rem, current_date, 'CASH', null, 'sno: staff early settlement');
  select status into v_status from public.bmr_accounts where id = v_bmr2;
  perform public.t_assert(15, 'STAFF can perform an early/full settlement',
    (public.sno_remaining(v_bmr2) = 0), format('remaining=%s', public.sno_remaining(v_bmr2)));
  perform public.t_assert(16, 'STAFF-settled BMR reaches COMPLETED', (v_status = 'COMPLETED'), format('status=%s', v_status));

  v_land := public.create_land_registration(
    'SNO-DEED-001', current_date, v_bmr2, 'SNO Buyer', 'SNO Seller', 5.00, 'katha', 'sno: staff land registration',
    jsonb_build_array(jsonb_build_object('bmr_property_id', v_bp2, 'mouza', 'SNO', 'khatian', 'K-1', 'dag_number', 'D-1')),
    null);
  select registered_by into v_owner from public.land_registrations where id = v_land;
  perform public.t_assert(17, 'STAFF can create a land registration (normal operation)', (v_land is not null), '');
  perform public.t_assert(18, 'land registration is attributed to the STAFF actor', (v_owner = public.sno_staff_id()),
    format('registered_by=%s', v_owner));
end $$;
-- ===========================================================================
-- Scenario B — STAFF is NEVER destructive: RPC walls + direct-table walls.
-- ===========================================================================
create or replace function public.sno_scenario_staff_destructive() returns void
language plpgsql as $$
declare
  v_bmr uuid; v_bmr2 uuid; v_cust uuid; v_pay uuid; v_dev uuid; v_reg uuid; v_bp uuid; v_nom uuid;
  v_msg text; v_rows int; v_ins int; v_live int;
begin
  v_bmr := public.sno_bmr_id();
  v_bmr2 := public.sno_bmr2_id();
  v_cust := public.sno_customer_id();
  v_pay := public.sno_payment_id(v_bmr);
  v_dev := public.sno_dev_charge_id(v_bmr);
  v_reg := public.sno_reg_charge_id(v_bmr);
  v_bp := public.sno_bp_id(v_bmr);

  -- Every destructive RPC must be refused by require_admin() even though the
  -- STAFF is a full member of the company that owns the records.
  v_msg := public.sno_try(format('select public.cancel_bmr(%L::uuid, %L::text, null::uuid)', v_bmr, 'sno'));
  perform public.t_assert(19, 'STAFF cannot cancel a BMR (cancel_bmr)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.cancel_payment(%L::uuid, %L::text, null::uuid)', v_pay, 'sno'));
  perform public.t_assert(20, 'STAFF cannot cancel a payment (cancel_payment)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.bounce_cheque(%L::uuid, %L::text, null::uuid)', v_pay, 'sno'));
  perform public.t_assert(21, 'STAFF cannot bounce a cheque (bounce_cheque)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.refund_payment(%L::uuid, %L::uuid, 100.00, current_date, %L::public.payment_method, %L::text, null::uuid, null::uuid[], null::uuid)',
                                 v_bmr, v_pay, 'CASH', 'sno'));
  perform public.t_assert(22, 'STAFF cannot refund a payment (refund_payment)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.cancel_refund(%L::uuid, %L::text, null::uuid)', '99999999-9999-9999-9999-999999999999', 'sno'));
  perform public.t_assert(23, 'STAFF cannot cancel a refund (cancel_refund)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.cancel_settlement(%L::uuid, %L::text, null::uuid, %L::uuid)', v_bmr2, 'sno', v_pay));
  perform public.t_assert(24, 'STAFF cannot cancel a settlement (cancel_settlement)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.void_registration_charge(%L::uuid, %L::text, null::uuid)', v_reg, 'sno'));
  perform public.t_assert(25, 'STAFF cannot void a registration charge (void_registration_charge)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.remove_customer(%L::uuid, null::uuid)', v_cust));
  perform public.t_assert(26, 'STAFF cannot remove a customer (remove_customer)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.remove_project(%L::uuid, null::uuid)', public.sno_project_id()));
  perform public.t_assert(27, 'STAFF cannot remove a project (remove_project)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.remove_property(%L::uuid, null::uuid)', public.sno_property_id()));
  perform public.t_assert(28, 'STAFF cannot remove a property (remove_property)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.remove_customer_document(%L::uuid, null::uuid)', '99999999-9999-9999-9999-999999999998'));
  perform public.t_assert(29, 'STAFF cannot remove a customer document (remove_customer_document)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.remove_bmr_document(%L::uuid, null::uuid)', '99999999-9999-9999-9999-999999999997'));
  perform public.t_assert(30, 'STAFF cannot remove a BMR document (remove_bmr_document)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.rebuild_bmr_caches(%L::uuid, null::uuid)', v_bmr));
  perform public.t_assert(31, 'STAFF cannot rebuild BMR caches (rebuild_bmr_caches)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.promote_staff_to_admin(%L::uuid)', public.sno_nadia_id()));
  perform public.t_assert(32, 'STAFF cannot promote another STAFF (promote_staff_to_admin)', public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));

  -- The retired ownership transfer is refused at the DATABASE layer: 00070
  -- revoked EXECUTE from authenticated/anon (the require_admin() wall inside
  -- remains as the second line of defense).
  v_msg := public.sno_try(format('select public.transfer_ownership(%L::uuid, %L::uuid, current_date, null::uuid, %L::text)', v_bmr, v_cust, 'sno'));
  perform public.t_assert(33, 'STAFF cannot call the retired transfer_ownership (EXECUTE revoked)',
    (v_msg is not null and (public.sno_auth_blocked(v_msg) or v_msg like '%permission denied for function%')),
    coalesce(v_msg, 'NO ERROR - call succeeded'));

  perform public.t_assert(34, 'transfer_ownership has no EXECUTE grant for authenticated or anon',
    (not has_function_privilege('authenticated', 'public.transfer_ownership(uuid,uuid,date,uuid,text)', 'execute')
     and not has_function_privilege('anon', 'public.transfer_ownership(uuid,uuid,date,uuid,text)', 'execute')), '');

  -- Direct DELETE channels: the 4T *_delete_admin policies filter every row a
  -- STAFF can see, so the statement affects 0 rows and the row survives.
  begin
    delete from public.customers where id = v_cust;
    get diagnostics v_rows = row_count;
  exception when others then v_rows := -99; end;
  v_live := public.sno_count(format('select count(*) from public.customers where id = %L::uuid', v_cust));
  perform public.t_assert(35, 'STAFF cannot DELETE a customer row (0 rows affected, row survives)',
    (v_rows = 0 and v_live = 1), format('rows=%s live=%s', v_rows, v_live));

  begin
    delete from public.bmr_accounts where id = v_bmr;
    get diagnostics v_rows = row_count;
  exception when others then v_rows := -99; end;
  v_live := public.sno_count(format('select count(*) from public.bmr_accounts where id = %L::uuid', v_bmr));
  perform public.t_assert(36, 'STAFF cannot DELETE a BMR row (0 rows affected, row survives)',
    (v_rows = 0 and v_live = 1), format('rows=%s live=%s', v_rows, v_live));

  begin
    delete from public.projects where id = public.sno_project_id();
    get diagnostics v_rows = row_count;
  exception when others then v_rows := -99; end;
  perform public.t_assert(37, 'STAFF cannot DELETE a project row (0 rows affected)', (v_rows = 0), format('rows=%s', v_rows));

  -- nominees: adding one is normal company work, deleting one is destructive.
  insert into public.nominees (customer_id, full_name, relation) values (v_cust, 'SNO Nominee', 'sibling')
  returning id into v_nom;
  v_ins := public.sno_count(format('select count(*) from public.nominees where id = %L::uuid', v_nom));
  perform public.t_assert(38, 'STAFF can add a nominee (normal customer work)', (v_ins = 1), format('rows=%s', v_ins));

  begin
    delete from public.nominees where id = v_nom;
    get diagnostics v_rows = row_count;
  exception when others then v_rows := -99; end;
  v_live := public.sno_count(format('select count(*) from public.nominees where id = %L::uuid', v_nom));
  perform public.t_assert(39, 'STAFF cannot DELETE a nominee row (ADMIN-only policy)',
    (v_rows = 0 and v_live = 1), format('rows=%s live=%s', v_rows, v_live));

  -- Trash: removing a trash entry is destructive authority too.
  begin
    delete from public.deleted_records where id = '66666666-6666-6666-6666-6666666666f2';
    get diagnostics v_rows = row_count;
  exception when others then v_rows := -99; end;
  v_live := public.sno_count_definer('select count(*) from public.deleted_records where id = ''66666666-6666-6666-6666-6666666666f2''');
  perform public.t_assert(40, 'STAFF cannot DELETE a trash entry (deleted_records ADMIN-only policy)',
    (v_rows = 0 and v_live = 1), format('rows=%s live=%s', v_rows, v_live));

  -- Soft delete / restore (a deleted_at flip) is destructive: ADMIN only.
  v_msg := public.sno_try(format('update public.customers set deleted_at = now() where id = %L::uuid', v_cust));
  perform public.t_assert(41, 'STAFF cannot soft-delete a customer (deleted_at guard)',
    (v_msg is not null and v_msg like '%soft delete/restore is a destructive operation reserved for ADMIN%'),
    coalesce(v_msg, 'NO ERROR - update succeeded'));

  v_msg := public.sno_try('update public.customers set deleted_at = null where id = ''66666666-6666-6666-6666-6666666666f1''');
  perform public.t_assert(42, 'STAFF cannot restore a trashed customer (deleted_at guard)',
    (v_msg is not null and v_msg like '%soft delete/restore is a destructive operation reserved for ADMIN%'),
    coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- Lifecycle / financial state flips are ADMIN-only on the direct path.
  v_msg := public.sno_try(format('update public.bmr_accounts set status = ''CANCELLED'' where id = %L::uuid', v_bmr));
  perform public.t_assert(43, 'STAFF cannot cancel a BMR by direct UPDATE (lifecycle guard)',
    (v_msg is not null and v_msg like '%lifecycle/financial state changes are destructive operations reserved for ADMIN%'),
    coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- SNO-203 is still AVAILABLE at this point (SNO-201/202 were booked by the
  -- normal flows above), so this is a REAL lifecycle flip, not a no-op write
  -- the guard's fast path would allow through.
  v_msg := public.sno_try(format('update public.properties set status = ''BOOKED'' where id = %L::uuid', public.sno_property_id3()));
  perform public.t_assert(44, 'STAFF cannot book a plot by direct UPDATE (lifecycle guard)',
    (v_msg is not null and v_msg like '%lifecycle/financial state changes are destructive operations reserved for ADMIN%'),
    coalesce(v_msg, 'NO ERROR - update succeeded'));

  v_msg := public.sno_try(format('update public.bmr_properties set booking_money_amount = booking_money_amount + 1 where id = %L::uuid', v_bp));
  perform public.t_assert(45, 'STAFF cannot change booking money by direct UPDATE (lifecycle guard)',
    -- 00047-lineage bmr_properties_guard fires BEFORE part3's lifecycle guard
    -- and rejects with its own message — an equally valid DB-layer denial.
    (v_msg is not null and (v_msg like '%lifecycle/financial state changes are destructive operations reserved for ADMIN%'
                         or v_msg like '%bmr_properties: link identity and booking-money term are immutable%')),
    coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- Ownership / membership are immutable for a member session.
  v_msg := public.sno_try(format('update public.customers set owner_id = %L::uuid where id = %L::uuid', public.sno_admin_id(), v_cust));
  perform public.t_assert(46, 'STAFF cannot re-point owner_id (immutability guard)',
    (v_msg is not null and v_msg like '%owner_id is immutable%'), coalesce(v_msg, 'NO ERROR - update succeeded'));

  v_msg := public.sno_try(format('update public.customers set company_id = %L::uuid where id = %L::uuid', public.sno_org_b_id(), v_cust));
  perform public.t_assert(47, 'STAFF cannot move a row to another company (company immutability guard)',
    (v_msg is not null and v_msg like '%company_id is immutable%'), coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- Forged INSERT attributes are rejected by the INSERT policies.
  v_msg := public.sno_try(format('insert into public.customers (full_name, phone, owner_id) values (''SNO forged owner'', ''017'', %L::uuid)', public.sno_admin_id()));
  perform public.t_assert(48, 'STAFF cannot forge owner_id on INSERT (RLS)',
    (v_msg is not null and v_msg like '%row-level security%'), coalesce(v_msg, 'NO ERROR - insert succeeded'));

  v_msg := public.sno_try(format('insert into public.customers (full_name, phone, company_id) values (''SNO forged company'', ''017'', %L::uuid)', public.sno_org_b_id()));
  perform public.t_assert(49, 'STAFF cannot forge company_id on INSERT (RLS)',
    (v_msg is not null and v_msg like '%row-level security%'), coalesce(v_msg, 'NO ERROR - insert succeeded'));

  -- Ledger internals: the direct authenticated write channel is revoked.
  -- (Column names mirror the real schema — payment_allocations has
  -- installment_id, not target_id; the ACL denial fires before any
  -- constraint check, so the dummy installment_id value is never validated.)
  v_msg := public.sno_try(format('insert into public.payment_allocations (payment_id, bmr_id, allocation_type, installment_id, amount) values (%L::uuid, %L::uuid, ''INSTALLMENT'', %L::uuid, 1.00)', v_pay, v_bmr, v_bmr));
  perform public.t_assert(50, 'STAFF cannot write ledger internals directly (payment_allocations revoked)',
    (v_msg is not null and (v_msg like '%permission denied%' or v_msg like '%row-level security%')),
    coalesce(v_msg, 'NO ERROR - insert succeeded'));
end $$;

-- ===========================================================================
-- Scenario C — shared company: Rahim (STAFF) creates, Nadia (STAFF, same
-- company) opens and edits, and the ADMIN manages the very same records.
-- ===========================================================================
create or replace function public.sno_scenario_nadia() returns void
language plpgsql as $$
declare
  v_cust uuid; v_bmr uuid; v_bp uuid;
  v_rows int; v_amt numeric; v_cnt int; v_msg text;
begin
  -- Nadia is a normal company operator too: she creates her own customer/BMR.
  insert into public.customers (full_name, phone, nid)
  values ('Nadia 4T Customer', '01790000004', 'N-NID-4T')
  returning id into v_cust;
  v_bmr := public.create_bmr(v_cust, public.sno_project_id(), 1000.00, null);
  v_bp := public.link_plot_to_bmr(v_bmr, public.sno_property_id3(), current_date, 50000.00, null);
  perform public.t_assert(51, 'Nadia (STAFF) can create her own customer, BMR and plot link',
    (v_cust is not null and v_bmr is not null and v_bp is not null), '');

  -- Shared read: Rahim's records are visible to Nadia (same company).
  v_cnt := public.sno_count(format('select count(*) from public.bmr_accounts where id = %L::uuid', public.sno_bmr_id()));
  perform public.t_assert(52, 'Nadia can OPEN the BMR created by Rahim (shared company read)', (v_cnt = 1), format('rows=%s', v_cnt));
  v_cnt := public.sno_count(format('select count(*) from public.installments where bmr_id = %L::uuid', public.sno_bmr_id()));
  perform public.t_assert(53, 'Nadia sees the installment schedule of Rahim''s BMR', (v_cnt > 0), format('installments=%s', v_cnt));
  v_cnt := public.sno_count(format('select count(*) from public.customers where id = %L::uuid', public.sno_customer_id()));
  perform public.t_assert(54, 'Nadia sees the customer row created by Rahim (company-scoped SELECT)', (v_cnt = 1), format('rows=%s', v_cnt));

  -- Shared edit: Nadia edits Rahim's BMR through the normal-operation RPC ...
  begin
    perform public.edit_installment_schedule(public.sno_bmr_id(), 1300.00, 'sno: nadia edits rahim BMR', null);
    v_msg := null;
  exception when others then
    v_msg := sqlerrm;
  end;
  select installment_amount into v_amt from public.bmr_accounts where id = public.sno_bmr_id();
  perform public.t_assert(55, 'Nadia can EDIT the BMR created by Rahim (edit_installment_schedule)',
    (v_msg is null and v_amt = 1300.00), coalesce(v_msg, format('amount=%s', v_amt)));

  -- ... and Rahim's customer row directly (company-scoped UPDATE policy).
  update public.customers set address = 'edited by Nadia' where id = public.sno_customer_id();
  get diagnostics v_rows = row_count;
  perform public.t_assert(56, 'Nadia can EDIT the customer created by Rahim (direct UPDATE)', (v_rows = 1), format('rows=%s', v_rows));

  -- But she still cannot destroy it.
  begin
    delete from public.customers where id = public.sno_customer_id();
    get diagnostics v_rows = row_count;
  exception when others then v_rows := -99; end;
  perform public.t_assert(57, 'Nadia cannot DELETE the customer created by Rahim (ADMIN-only DELETE)', (v_rows = 0), format('rows=%s', v_rows));

  v_msg := public.sno_try(format('select public.cancel_bmr(%L::uuid, %L::text, null::uuid)', public.sno_bmr_id(), 'sno: nadia'));
  perform public.t_assert(58, 'Nadia cannot cancel the BMR created by Rahim (destructive wall)',
    public.sno_auth_blocked(v_msg), coalesce(v_msg, 'NO ERROR - call succeeded'));
end $$;

-- ===========================================================================
-- Scenario D — ADMIN: full company operator + destructive authority on the
-- very records the STAFF created (plus trash/restore authority).
-- ===========================================================================
create or replace function public.sno_scenario_admin() returns void
language plpgsql as $$
declare
  v_rows int; v_amt numeric; v_status public.bmr_status; v_cnt int; v_bmr uuid;
begin
  -- ADMIN manages the booking row the STAFF created (normal operation).
  perform public.edit_bmr_property_booking_money(public.sno_bp_id(public.sno_bmr_id()), 70000.00,
    'sno: admin manages the STAFF-created BMR', null);
  select booking_money_amount into v_amt from public.bmr_properties where id = public.sno_bp_id(public.sno_bmr_id());
  perform public.t_assert(59, 'ADMIN can manage the booking row the STAFF created', (v_amt = 70000.00), format('amount=%s', v_amt));

  -- ADMIN edits the customer the STAFF created.
  update public.customers set address = 'managed by ADMIN' where id = public.sno_customer_id();
  get diagnostics v_rows = row_count;
  perform public.t_assert(60, 'ADMIN can edit the customer the STAFF created (company scope)', (v_rows = 1), format('rows=%s', v_rows));

  -- ADMIN restores a trashed record (trash/restore authority); the STAFF was
  -- refused at assert 42.
  update public.customers set deleted_at = null, status = 'ACTIVE'
   where id = '66666666-6666-6666-6666-6666666666f1';
  get diagnostics v_rows = row_count;
  perform public.t_assert(61, 'ADMIN can restore a trashed record (destructive authority)', (v_rows = 1), format('rows=%s', v_rows));

  -- ADMIN cancels a dedicated STAFF-created BMR (destructive authority works).
  -- The id is resolved BEFORE the cancellation: the definer helper filters
  -- status <> 'CANCELLED' and would return NULL afterwards.
  v_bmr := public.sno_nadia_bmr_id();
  perform public.cancel_bmr(v_bmr, 'sno: admin cancels the STAFF-created BMR', null);
  select status into v_status from public.bmr_accounts where id = v_bmr;
  perform public.t_assert(62, 'ADMIN can cancel a STAFF-created BMR (destructive authority)', (v_status = 'CANCELLED'), format('status=%s', v_status));

  -- ADMIN purges a trash entry (the STAFF was refused at assert 40).
  delete from public.deleted_records where id = '66666666-6666-6666-6666-6666666666f2';
  get diagnostics v_rows = row_count;
  v_cnt := public.sno_count('select count(*) from public.deleted_records where id = ''66666666-6666-6666-6666-6666666666f2''');
  perform public.t_assert(63, 'ADMIN can purge a trash entry (the STAFF was refused)', (v_rows = 1 and v_cnt = 0), format('rows=%s live=%s', v_rows, v_cnt));
end $$;

-- ===========================================================================
-- Scenario E — actor identity and the pre-existing security invariants.
-- ===========================================================================
create or replace function public.sno_scenario_identity() returns void
language plpgsql as $$
declare
  v_actor uuid; v_msg text;
begin
  -- The actor is ALWAYS auth.uid(); a call may only echo it back.
  v_actor := public.require_company_member(null);
  perform public.t_assert(64, 'require_company_member() resolves the actor from auth.uid()',
    (v_actor = public.sno_staff_id()), format('actor=%s', v_actor));

  v_msg := public.sno_try(format('select public.require_company_member(%L::uuid)', public.sno_admin_id()));
  perform public.t_assert(65, 'forged p_actor_id is rejected by require_company_member()',
    (v_msg is not null and v_msg like '%does not match the authenticated session%'), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.create_bmr(%L::uuid, %L::uuid, 1000.00, %L::uuid)',
                                public.sno_customer_id(), public.sno_project_id(), public.sno_admin_id()));
  perform public.t_assert(66, 'normal-operation RPC refuses a forged actor id (create_bmr)',
    (v_msg is not null and v_msg like '%does not match the authenticated session%'), coalesce(v_msg, 'NO ERROR - call succeeded'));

  -- Role / company membership stay non-self-assignable (00043/00069 intact).
  v_msg := public.sno_try('update public.profiles set role = ''ADMIN'' where id = auth.uid()');
  perform public.t_assert(67, 'STAFF cannot promote their own role (00043/00069 guard intact)',
    (v_msg is not null and v_msg like '%only an active ADMIN may change role or is_active%'), coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- Batch 4X / 00073 additionally makes membership infrastructure-only, so
  -- the denial carries its own message instead of the 00069 role message.
  v_msg := public.sno_try(format('update public.profiles set company_id = %L::uuid where id = auth.uid()', public.sno_org_b_id()));
  perform public.t_assert(68, 'STAFF cannot change their own company (00073: membership is infrastructure-only)',
    (v_msg is not null and v_msg like '%company membership is provisioned by trusted infrastructure%'), coalesce(v_msg, 'NO ERROR - update succeeded'));

  v_msg := public.sno_try('update public.profiles set mfa_enrolled_at = now() where id = auth.uid()');
  perform public.t_assert(69, 'STAFF cannot write the MFA marker (00063 guard intact)',
    (v_msg is not null and v_msg like '%mfa_enrolled_at is server-maintained%'), coalesce(v_msg, 'NO ERROR - update succeeded'));
end $$;

-- ===========================================================================
-- Scenario F — a company-less (detached) actor stays fail-closed.
-- ===========================================================================
create or replace function public.sno_scenario_companyless() returns void
language plpgsql as $$
declare
  v_company uuid; v_msg text; v_data int;
begin
  select company_id into v_company from public.profiles where id = auth.uid();
  perform public.t_assert(70, 'detached account stays company-less (no automatic membership guess)',
    (v_company is null), format('company=%s', v_company));

  v_data := public.sno_count('select count(*) from public.customers')
          + public.sno_count('select count(*) from public.bmr_accounts')
          + public.sno_count('select count(*) from public.land_registrations');
  perform public.t_assert(71, 'company-less user sees ZERO company business data (fail-closed)', (v_data = 0), format('rows=%s', v_data));

  v_msg := public.sno_try('insert into public.customers (full_name, phone) values (''SNO companyless customer'', ''017'')');
  perform public.t_assert(72, 'company-less user cannot create business rows (company_id trigger fail-closed)',
    (v_msg is not null and v_msg like '%a session without company membership cannot create business records%'),
    coalesce(v_msg, 'NO ERROR - insert succeeded'));
end $$;

-- ===========================================================================
-- Scenario G — Company B STAFF: zero access to Company A (read, write, RPC).
-- ===========================================================================
create or replace function public.sno_scenario_company_b() returns void
language plpgsql as $$
declare
  v_rows int; v_msg text; v_visible int; v_cnt int;
begin
  v_visible := public.sno_count('select count(*) from public.customers');
  -- Company B's own fixture customer (created by its ADMIN above) is the ONLY
  -- row Company B may see; every Company A table must read ZERO.
  perform public.t_assert(73, 'Company B STAFF sees ONLY its own fixture customer and ZERO Company A rows',
    (v_visible = 1
     and public.sno_count('select count(*) from public.customers where id = ''55555555-5555-5555-5555-5555555555b1''') = 1
     and public.sno_count('select count(*) from public.bmr_accounts') = 0
     and public.sno_count('select count(*) from public.installments') = 0
     and public.sno_count('select count(*) from public.projects') = 0
     and public.sno_count('select count(*) from public.properties') = 0
     and public.sno_count('select count(*) from public.land_registrations') = 0
     and public.sno_count('select count(*) from public.payments') = 0
     and public.sno_count('select count(*) from public.development_charges') = 0),
    format('customers=%s', v_visible));

  update public.customers set phone = '01700000000' where id = public.sno_customer_id();
  get diagnostics v_rows = row_count;
  perform public.t_assert(74, 'Company B STAFF cannot UPDATE a Company A customer (0 rows)', (v_rows = 0), format('rows=%s', v_rows));

  begin
    delete from public.customers where id = public.sno_customer_id();
    get diagnostics v_rows = row_count;
  exception when others then v_rows := -99; end;
  perform public.t_assert(75, 'Company B STAFF cannot DELETE a Company A customer (0 rows)', (v_rows = 0), format('rows=%s', v_rows));

  v_cnt := public.sno_count('select count(*) from public.organizations');
  perform public.t_assert(76, 'Company B sees only its own organization row', (v_cnt = 1), format('orgs=%s', v_cnt));

  v_msg := public.sno_try(format('select public.create_bmr(%L::uuid, %L::uuid, 1000.00, null::uuid)',
                                public.sno_customer_id(), public.sno_project_id()));
  perform public.t_assert(77, 'Company B cannot create a BMR on a Company A customer (owns_* boundary)',
    (v_msg is not null and v_msg like '%is not owned by the authenticated user%'), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('select public.edit_installment_schedule(%L::uuid, 999.00, %L::text, null::uuid)',
                                public.sno_bmr_id(), 'sno: cross company'));
  perform public.t_assert(78, 'Company B cannot edit a Company A BMR through the RPC (owns_* boundary)',
    (v_msg is not null and v_msg like '%is not owned by the authenticated user%'), coalesce(v_msg, 'NO ERROR - call succeeded'));

  v_msg := public.sno_try(format('insert into public.customers (full_name, phone, company_id) values (''SNO B forged'', ''017'', %L::uuid)',
                                public.sno_org_a_id()));
  perform public.t_assert(79, 'Company B cannot stamp a new row with Company A''s company id (RLS)',
    (v_msg is not null and v_msg like '%row-level security%'), coalesce(v_msg, 'NO ERROR - insert succeeded'));
end $$;

-- ===========================================================================
-- Scenario H — Company B ADMIN: the cross-company refusal is the COMPANY
-- boundary, not the role wall (its own company keeps working).
-- ===========================================================================
create or replace function public.sno_scenario_company_b_admin() returns void
language plpgsql as $$
declare
  v_msg text; v_cnt int; v_cust uuid;
begin
  v_msg := public.sno_try(format('select public.create_bmr(%L::uuid, %L::uuid, 1000.00, null::uuid)',
                                public.sno_customer_id(), public.sno_project_id()));
  perform public.t_assert(80, 'Company B ADMIN is refused on a Company A customer (company boundary, not role)',
    (v_msg is not null and v_msg like '%is not owned by the authenticated user%'), coalesce(v_msg, 'NO ERROR - call succeeded'));

  insert into public.customers (full_name, phone, nid) values ('Company B Customer 2', '01722222222', 'B-NID-2')
  returning id into v_cust;
  v_cnt := public.sno_count(format('select count(*) from public.customers where id = %L::uuid', v_cust));
  perform public.t_assert(81, 'Company B ADMIN still operates inside its own company (positive control)',
    (v_cust is not null and v_cnt = 1), format('rows=%s', v_cnt));
end $$;

-- ===========================================================================
-- Scenario I — Company A STAFF: the boundary holds in the other direction.
-- ===========================================================================
create or replace function public.sno_scenario_a_isolation() returns void
language plpgsql as $$
declare v_cnt int;
begin
  v_cnt := public.sno_count('select count(*) from public.customers where id = ''55555555-5555-5555-5555-5555555555b1''');
  perform public.t_assert(82, 'Company A STAFF cannot read a Company B customer row', (v_cnt = 0), format('rows=%s', v_cnt));
end $$;

-- ===========================================================================
-- Run every scenario under its identity (set role emulates PostgREST).
-- ===========================================================================

-- 1) Dev Staff (STAFF, "Rahim") — normal operations.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.sno_scenario_staff_normal();

-- 2) Dev Staff — destructive walls.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.sno_scenario_staff_destructive();

-- 3) Dev Staff — actor identity + pre-existing invariants.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.sno_scenario_identity();

-- 4) Dev Staff — the boundary in the Company A -> Company B direction.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.sno_scenario_a_isolation();

-- 5) Nadia (STAFF, same company) — shared-company collaboration.
reset role;
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555501', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.sno_scenario_nadia();

-- ---------------------------------------------------------------------------
-- Interim visibility: report failures found SO FAR (the suite keeps running so
-- one hard abort cannot hide the rest of the run).
-- ---------------------------------------------------------------------------
select test_no, name, detail from test_results where not passed order by test_no;

-- 4) Dev Staff — the boundary in the Company A -> Company B direction.
-- 6) Dev Admin (ADMIN) — full operator + destructive authority.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.sno_scenario_admin();

-- 7) Company B STAFF — cross-company isolation.
reset role;
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555502', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.sno_scenario_company_b();

-- 8) Company B ADMIN — the refusal is the company boundary, not the role wall.
reset role;
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555503', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.sno_scenario_company_b_admin();

-- 9) Company-less fresh signup — fail-closed.
reset role;
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555504', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.sno_scenario_companyless();

reset role;

-- ===========================================================================
-- Integrity gate: the STAFF's destructive attempts removed NOTHING; the only
-- row that disappeared is the trash entry the ADMIN purged on purpose.
-- ===========================================================================
do $$
declare t text; v_before bigint; v_after bigint; v_removed int := 0; v_msg text := '';
begin
  for t, v_before in select tbl, n from sno_baseline loop
    execute format('select count(*) from public.%I', t) into v_after;
    if v_after < v_before then
      v_removed := v_removed + (v_before - v_after);
      v_msg := v_msg || format('%s:%s->%s ', t, v_before, v_after);
    end if;
  end loop;
  perform public.t_assert(83, 'only the ADMIN purge removed a row; every STAFF destructive attempt removed nothing',
    (v_removed = 1 and v_msg like '%deleted_records:%'), v_msg);
end $$;

do $$
declare v_status public.bmr_status; v_cnt int;
begin
  select status into v_status from public.bmr_accounts where bmr_number = '100';
  select count(*) into v_cnt from public.installments
   where bmr_id = (select id from public.bmr_accounts where bmr_number = '100');
  perform public.t_assert(84, 'seeded BMR 100 survived every STAFF destructive attempt (ACTIVE, 50 installments)',
    (v_status = 'ACTIVE' and v_cnt = 50), format('status=%s installments=%s', v_status, v_cnt));
end $$;

-- ---------------------------------------------------------------------------
-- Report + gate
-- ---------------------------------------------------------------------------
select test_no, name, case when passed then 'PASS' else 'FAIL' end as result, detail
  from test_results order by test_no;

do $$
declare v_fail int; v_total int;
begin
  select count(*) into v_total from test_results;
  select count(*) into v_fail from test_results where not passed;
  if v_fail > 0 then
    raise exception 'COMPANY STAFF NORMAL OPERATION TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % COMPANY STAFF NORMAL OPERATION TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;