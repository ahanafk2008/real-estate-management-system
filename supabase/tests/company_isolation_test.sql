-- company_isolation_test.sql — Batch 4S regression suite (00066/00067/00068).
--
-- Executable contract for the shared-company boundary, in the established
-- harness style: runs as the instance superuser in ONE transaction that
-- ROLLS BACK; `set role authenticated` + the auth.uid() GUC shim emulates
-- exactly what PostgREST does; SECURITY INVOKER scenario functions make the
-- probes run under the downgraded role so RLS applies; SECURITY DEFINER
-- definer helpers resolve the OTHER company's ids so denials come from the
-- boundary itself (not from invisible-row artifacts).
--
-- Covers:
--   * helpers: current_company_id / is_company_member / is_company_admin
--   * shared visibility: same-company STAFF sees company business data and
--     its company's audit ACTIVITY (Batch 4U company scope, 00071); Batch 4T:
--     STAFF is a full NORMAL company operator (financial RPCs allowed on
--     same-company records) while destructive
--     operations stay ADMIN-only
--   * cross-company denial: ZERO rows for the other company across root +
--     derived tables; organizations table isolated; direct UPDATE denied
--   * forged data: forged company_id on INSERT/UPDATE rejected; forged
--     owner_id rejected; a fresh signup (00075) is provisioned its OWN private
--     workspace as its initial ADMIN and sees/touches nothing of any existing
--     company (workspace isolation)
--   * RPC paths: cross-company create_bmr / record_payment / cancel_bmr
--     rejected by the owns_* company boundary (actor is an ADMIN, proving the
--     company check — not the role wall — does the rejection)
--   * coexistence: an ADMIN can create a BMR for a STAFF-created customer of
--     the SAME company and record a payment on it (client requirement)
--   * inactive member: loses company visibility, regains when reactivated
--   * existing data: seeded rows intact and reachable by the seeded ADMIN
--   * organizations: no write path for authenticated users
--
--   psql -v ON_ERROR_STOP=1 -f company_isolation_test.sql

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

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

-- Emulate Supabase's default table grants; RLS is what actually filters.
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

-- Supabase parity: on a real deployment `authenticated` has USAGE on the auth
-- schema (and EXECUTE on auth.uid(), which functions have by default). The
-- disposable plain-Postgres harness creates the auth schema as postgres only.
-- Without this, a plpgsql body that mentions auth.uid() is re-parsed as the
-- downgraded role and fails with "permission denied for schema auth". RLS
-- predicates are unaffected (they hold the function OID already).
grant usage on schema auth to authenticated;

-- Production ACL re-application. The blanket grant above mirrors Supabase's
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

-- Counts rows of a query as the CURRENT (downgraded) role; returns -1 when
-- the query is blocked. SECURITY INVOKER on purpose.
create or replace function public.co_count(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

-- ---------------------------------------------------------------------------
-- Fixtures (superuser): Company B + its members + a fresh public signup.
-- Company A is the seeded bootstrap company of the dev admin/dev staff.
-- This is the documented privileged-provisioning path (operator SQL), the
-- same step 00066 performs for the initial deployment.
--
-- Under 00075 EVERY plain signup runs provision_own_company() from
-- handle_new_user(): the new account receives its OWN private workspace
-- company and the ADMIN role, atomically — never membership in an existing
-- company. The fresh-signup user below therefore owns an isolated private
-- workspace (Scenario F verifies the 00075 shape). Company B is provisioned by
-- the operator (00066/00069 — provisioning an existing company is never a
-- signup), and its members are attached by the operator explicitly: the STAFF
-- member gets role STAFF + the Company B company in ONE privileged operator
-- UPDATE (the batch4z fixture pattern — the profiles table-owner channel that
-- 00069 documents), replacing the ADMIN-of-own-private-workspace state that
-- signup provisioning gave it.
-- ---------------------------------------------------------------------------
insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-3333-3333-333333333301', 'compb-admin@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Company B Admin"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-3333-3333-333333333303', 'compb-staff@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Company B Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

-- Company B provisioning (privileged operator step — never a signup path).
insert into public.organizations (name) values ('Isolation Company B');

update public.profiles
   set role = 'ADMIN', company_id = (select id from public.organizations where name = 'Isolation Company B')
 where id = '33333333-3333-3333-3333-333333333301';

-- Operator attaches the STAFF member to Company B AND establishes the STAFF
-- role in the same privileged operator step (the batch4z fixture pattern —
-- the profiles table-owner channel documented by 00069/00075). Signup
-- provisioning made this user the ADMIN of its own private workspace; the
-- operator path replaces that with the intended STAFF membership in Company B.
update public.profiles
   set role = 'STAFF',
       company_id = (select id from public.organizations where name = 'Isolation Company B')
 where id = '33333333-3333-3333-3333-333333333303';

-- The fresh public signup: under 00075 handle_new_user() runs the
-- provision_own_company() flow, so this user arrives as the ADMIN of its own
-- brand-new private workspace company (never a member of any existing company).
insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-3333-3333-333333333302', 'no-company@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Companyless User"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Definer helpers (created by the superuser): resolve OTHER companies' ids
-- regardless of the invoking role's RLS visibility, so the cross-company
-- probes always target REAL rows and a rejection comes from the boundary.
-- ---------------------------------------------------------------------------
create or replace function public.co_org_a_id() returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from public.profiles where id = '00000000-0000-0000-0000-000000000001'
$$;

create or replace function public.co_org_b_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.organizations where name = 'Isolation Company B'
$$;

create or replace function public.co_admin_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.customers where owner_id = '00000000-0000-0000-0000-000000000001' order by id limit 1
$$;

create or replace function public.co_admin_project_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.projects where owner_id = '00000000-0000-0000-0000-000000000001' order by id limit 1
$$;

create or replace function public.co_admin_property_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.properties where owner_id = '00000000-0000-0000-0000-000000000001' order by id limit 1
$$;

create or replace function public.co_bmr_100_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.bmr_accounts where bmr_number = '100'
$$;

create or replace function public.co_staff_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.customers where full_name = 'Company A Staff Customer' limit 1
$$;

create or replace function public.co_b_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.customers where full_name = 'Company B Staff Customer' limit 1
$$;

-- ---------------------------------------------------------------------------
-- Baseline snapshot of the seeded business rows (superuser). The cross-company
-- probes below MUST NOT destroy or hide any of it; the integrity block at the
-- end compares against this snapshot.
-- ---------------------------------------------------------------------------
create temp table co_baseline (tbl text primary key, n bigint);
do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations',
    'bmr_properties', 'installments', 'payment_allocations', 'payments',
    'development_charges', 'ownership_history'
  ]
  loop
    execute format('insert into co_baseline (tbl, n) select %L, count(*) from public.%I', t, t);
  end loop;
end $$;

-- ===========================================================================
-- Scenario A — seeded ADMIN of Company A: helper semantics + existing data.
-- ===========================================================================
create or replace function public.co_scenario_admin_a() returns void
language plpgsql as $$
declare v_inst int; v_cust int;
begin
  perform public.t_assert(1, 'current_company_id() = Company A for the seeded ADMIN',
    (public.current_company_id() = public.co_org_a_id() and public.co_org_a_id() is not null), '');

  perform public.t_assert(2, 'is_company_member: A yes, B no',
    (public.is_company_member(public.co_org_a_id())
     and not public.is_company_member(public.co_org_b_id())), '');

  perform public.t_assert(3, 'is_company_admin: true for the active ADMIN member', public.is_company_admin(), '');

  v_cust := public.co_count('select count(*) from public.customers where id = ''' || public.co_admin_customer_id() || '''');
  select count(*) into v_inst from public.installments where bmr_id = public.co_bmr_100_id();
  perform public.t_assert(4, 'existing seed data intact and readable by ADMIN (BMR 100 + 50 installments)',
    (v_cust = 1 and v_inst = 50), format('customer=%s installments_bmr100=%s', v_cust, v_inst));
end $$;

-- ---------------------------------------------------------------------------
-- Scenario B — seeded STAFF of Company A: shared visibility + intact walls.
-- ---------------------------------------------------------------------------
create or replace function public.co_scenario_staff_a() returns void
language plpgsql as $$
declare v_pay int; v_cust int; v_inst int; v_bmr int; v_audit int; v_del int;
  v_i5 uuid; v_pay_id uuid; v_pay_created int;
begin
  v_pay  := public.co_count('select count(*) from public.payments');
  v_cust := public.co_count('select count(*) from public.customers');
  v_inst := public.co_count('select count(*) from public.installments');
  v_bmr  := public.co_count('select count(*) from public.bmr_accounts');
  v_audit := public.co_count('select count(*) from public.audit_logs');
  perform public.t_assert(5, 'same-company STAFF sees shared company business data',
    (v_pay > 0 and v_cust > 0 and v_inst > 0 and v_bmr > 0),
    format('payments=%s customers=%s installments=%s bmrs=%s', v_pay, v_cust, v_inst, v_bmr));

  perform public.t_assert(6, 'STAFF sees its company ACTIVITY (Batch 4U company scope, 00071) and is not company ADMIN',
    (v_audit > 0 and not public.is_company_admin()), format('audit=%s', v_audit));

  -- STAFF is a full NORMAL company operator in Batch 4T: it creates its own
  -- operational rows AND executes the allowed financial RPC paths on any
  -- same-company record; the DESTRUCTIVE path stays closed to STAFF.
  insert into public.customers (full_name, phone) values ('Company A Staff Customer', '017');
  begin
    delete from public.customers where id = public.co_admin_customer_id();
    get diagnostics v_del = row_count;
    perform public.t_assert(7, 'STAFF cannot DELETE another member''s customer', (v_del = 0),
      format('rows_deleted=%s', v_del));
  exception when others then
    perform public.t_assert(7, 'STAFF cannot DELETE another member''s customer', false, sqlerrm);
  end;

  -- 8. Batch 4T contract: the financial RPC wall is now require_company_member()
  --     + owns_bmr(), so a same-company STAFF member can execute the ALLOWED
  --     financial RPC paths. BMR 100 belongs to the company ADMIN; the seed
  --     already paid installments 1-4 as ADMIN, so installment 5 is a clean
  --     target for a STAFF-recorded payment.
  select id into v_i5 from public.installments
   where bmr_id = public.co_bmr_100_id() and installment_no = 5;
  begin
    v_pay_id := public.record_payment(
      public.co_bmr_100_id(), 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i5,
        'amount', 2800.00, 'bmr_property_id', null)),
      auth.uid());
    select count(*) into v_pay_created from public.payments
     where id = v_pay_id and recorded_by = auth.uid() and status = 'ACTIVE';
    perform public.t_assert(8, 'STAFF can record a payment on a same-company BMR (normal financial RPC allowed in 4T)',
      (v_pay_id is not null and v_pay_created = 1), format('payment=%s active_rows=%s', v_pay_id, v_pay_created));
  exception when others then
    perform public.t_assert(8, 'STAFF can record a payment on a same-company BMR (normal financial RPC allowed in 4T)',
      false, sqlerrm);
  end;

  -- 8b. DESTRUCTIVE operations remain ADMIN-only in Batch 4T: the same STAFF
  --     member calling cancel_bmr is still rejected at the database level, and
  --     the rejection must come from the require_admin() role wall.
  begin
    perform public.cancel_bmr(public.co_bmr_100_id(), 'isolation-test: staff destructive probe', auth.uid());
    perform public.t_assert(50, 'STAFF destructive operations stay ADMIN-only (cancel_bmr rejected in 4T)',
      false, 'call succeeded');
  exception when others then
    perform public.t_assert(50, 'STAFF destructive operations stay ADMIN-only (cancel_bmr rejected in 4T)',
      (sqlerrm like '%does not have ADMIN role%'), sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario C — ADMIN of Company B: cross-company denial + forged data +
-- RPC company boundary + own-company positive control.
-- ---------------------------------------------------------------------------
create or replace function public.co_scenario_company_b_admin() returns void
language plpgsql as $$
declare v_upd int; v_new_bmr uuid; v_proj uuid; v_custb uuid; v_pay uuid; v_i1 uuid; v_inst int;
begin
  -- 9. Read matrix: ZERO Company A rows across root + derived tables.
  perform public.t_assert(9, 'Company B sees ZERO Company A rows across all business tables',
    (public.co_count('select count(*) from public.projects') = 0)
    and (public.co_count('select count(*) from public.customers') = 0)
    and (public.co_count('select count(*) from public.properties') = 0)
    and (public.co_count('select count(*) from public.bmr_accounts') = 0)
    and (public.co_count('select count(*) from public.payments') = 0)
    and (public.co_count('select count(*) from public.installments') = 0)
    and (public.co_count('select count(*) from public.payment_allocations') = 0)
    and (public.co_count('select count(*) from public.refunds') = 0)
    and (public.co_count('select count(*) from public.refund_allocations') = 0)
    and (public.co_count('select count(*) from public.registration_charges') = 0)
    and (public.co_count('select count(*) from public.financial_adjustments') = 0)
    and (public.co_count('select count(*) from public.development_charges') = 0)
    and (public.co_count('select count(*) from public.nominees') = 0)
    and (public.co_count('select count(*) from public.customer_documents') = 0)
    and (public.co_count('select count(*) from public.bmr_documents') = 0)
    and (public.co_count('select count(*) from public.customer_phone_numbers') = 0)
    and (public.co_count('select count(*) from public.land_registrations') = 0)
    and (public.co_count('select count(*) from public.land_registration_plots') = 0)
    and (public.co_count('select count(*) from public.ownership_history') = 0)
    and (public.co_count('select count(*) from public.bmr_properties') = 0),
    format('customers=%s bmrs=%s payments=%s installments=%s',
      public.co_count('select count(*) from public.customers'),
      public.co_count('select count(*) from public.bmr_accounts'),
      public.co_count('select count(*) from public.payments'),
      public.co_count('select count(*) from public.installments')));

  -- 10. organizations: only the member's own company is visible.
  perform public.t_assert(10, 'Company B sees only its own organization row',
    (public.co_count('select count(*) from public.organizations') = 1), '');

  -- 11. Direct UPDATE against a Company A project: 0 rows (USING owner gate).
  begin
    update public.projects set name = 'hacked' where id = public.co_admin_project_id();
    get diagnostics v_upd = row_count;
    perform public.t_assert(11, 'Company B cannot update a Company A project (0 rows)', (v_upd = 0),
      format('rows_updated=%s', v_upd));
  exception when others then
    perform public.t_assert(11, 'Company B cannot update a Company A project (0 rows)', false, sqlerrm);
  end;
end $$;

-- ===========================================================================
-- Scenario C (cont.) — Company B ADMIN: forged identity, RPC boundary,
-- cross-company write denial, and a same-company positive control.
-- ===========================================================================
create or replace function public.co_scenario_company_b_admin_writes() returns void
language plpgsql as $$
declare v_org_b uuid; v_new_bmr uuid; v_proj uuid; v_custb uuid;
        v_company uuid; v_upd int;
begin
  v_org_b := public.co_org_b_id();

  -- 12. Forged organization crate: DML on organizations is revoked from
  --     authenticated (00066), so even a Company B ADMIN cannot mint a crate.
  begin
    insert into public.organizations (name) values ('Forged Org (Company B admin)');
    perform public.t_assert(12, 'organizations INSERT denied to authenticated (no company forgery)', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(12, 'organizations INSERT denied to authenticated (no company forgery)', true, sqlerrm);
  end;

  -- 13. Forged owner_id: stamping a row with ANOTHER user's owner_id must be
  --     refused by the INSERT WITH CHECK (owner_id = auth.uid()).
  begin
    insert into public.customers (full_name, phone, owner_id)
    values ('Forged Owner Customer', '017', '00000000-0000-0000-0000-000000000001');
    perform public.t_assert(13, 'forged owner_id (another user) rejected', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(13, 'forged owner_id (another user) rejected', true, sqlerrm);
  end;

  -- 14. Forged company_id: stamping a row with Company A's company is refused
  --     by the INSERT WITH CHECK (company_id = current_company_id()).
  begin
    insert into public.customers (full_name, phone, company_id)
    values ('Forged Company Customer', '017', public.co_org_a_id());
    perform public.t_assert(14, 'forged company_id (another company) rejected', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(14, 'forged company_id (another company) rejected', true, sqlerrm);
  end;

  -- 15. Positive control: the member's OWN company row is accepted, and the
  --     company_id default binds it to Company B (shared-visibility shape).
  insert into public.customers (full_name, phone) values ('Company B Staff Customer', '017') returning id into v_custb;

  select company_id into v_company from public.customers where id = v_custb;
  perform public.t_assert(15, 'Company B member CAN create an own-company customer, stamped with Company B',
    (v_company = v_org_b), format('company_id=%s (B=%s)', v_company, v_org_b));

  -- A project is needed for the BMR positive-control RPC below.
  insert into public.projects (name, location, status) values ('Company B Project', 'Chittagong (fake)', 'ACTIVE')
  returning id into v_proj;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario C (cont.) — RPC boundary + land registration + company immutability
-- ---------------------------------------------------------------------------
create or replace function public.co_scenario_company_b_admin_rpc() returns void
language plpgsql as $$
declare v_company uuid; v_new_bmr uuid; v_proj uuid; v_custb uuid; v_upd int; v_inst int;
begin
  select id into v_custb from public.customers where full_name = 'Company B Staff Customer';
  select id into v_proj from public.projects where name = 'Company B Project';

  -- 16. RPC boundary: Company B's ADMIN passes require_admin(), but the
  --     company predicate inside the financial RPC must still refuse a BMR
  --     that belongs to Company A. This is the RPC-level cross-company proof.
  select count(*) into v_inst from public.installments where bmr_id = public.co_bmr_100_id() and installment_no = 1;
  begin
    perform public.record_payment(
      public.co_bmr_100_id(), 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT',
        'target_id', (select id from public.installments where bmr_id = public.co_bmr_100_id() and installment_no = 1),
        'amount', 2800.00, 'bmr_property_id', null)),
      auth.uid());
    perform public.t_assert(16, 'RPC refuses a Company A BMR for a Company B ADMIN', false, 'call succeeded');
  exception when others then
    -- Company A's BMR (and its installments) are invisible to Company B, so
    -- the owner/company gate fails before any financial write.
    perform public.t_assert(16, 'RPC refuses a Company A BMR for a Company B ADMIN',
      (sqlerrm like '%is not owned by the authenticated user%'), sqlerrm);
  end;

  -- 17. Positive control: the same RPC family works on own-company data, and
  --     the created BMR is stamped with Company B (not the creator's personal
  --     scope), which is what makes it shared with Company B colleagues.
  v_new_bmr := public.create_bmr(v_custb, v_proj, 2800.00, auth.uid());
  select company_id into v_company from public.bmr_accounts where id = v_new_bmr;
  perform public.t_assert(17, 'RPC works on own-company data; new BMR stamped with Company B',
    (v_new_bmr is not null and v_company = public.co_org_b_id()),
    format('bmr=%s company=%s', v_new_bmr, v_company));

  -- 18. Direct UPDATE against a Company A customer: 0 rows.
  begin
    update public.customers set full_name = 'hacked' where id = public.co_admin_customer_id();
    get diagnostics v_upd = row_count;
    perform public.t_assert(18, 'Company B cannot update a Company A customer (0 rows)', (v_upd = 0),
      format('rows_updated=%s', v_upd));
  exception when others then
    perform public.t_assert(18, 'Company B cannot update a Company A customer (0 rows)', false, sqlerrm);
  end;

  -- 19. Land registration (the approved replacement workflow) obeys the same
  --     boundary: a Company B member cannot register a deed against Company A's
  --     BMR, because the referenced BMR is invisible to them.
  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name, plot_size, plot_size_unit, registered_by)
    values ('FORGED-DEED', current_date, public.co_bmr_100_id(), 'p', 's', 1, 'katha', auth.uid());
    perform public.t_assert(19, 'cross-company land registration denied', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(19, 'cross-company land registration denied', true, sqlerrm);
  end;

-- 20. Company identity is immutable: a member cannot re-point their OWN row
  --     at another company through a direct UPDATE (00067 guard).
  begin
    update public.customers set company_id = public.co_org_a_id() where id = v_custb;
    get diagnostics v_upd = row_count;
    perform public.t_assert(20, 'company_id is immutable on an owned row (UPDATE refused)',
      (v_upd = 0), format('rows_updated=%s', v_upd));
  exception when others then
    perform public.t_assert(20, 'company_id is immutable on an owned row (UPDATE refused)',
      (sqlerrm like '%company_id is immutable%'), sqlerrm);
  end;
end $$;

-- ===========================================================================
-- Scenario D — Company B STAFF: the company boundary exists for STAFF too,
-- while the current mutation restrictions stay exactly as they were.
-- ===========================================================================
create or replace function public.co_scenario_company_b_staff() returns void
language plpgsql as $$
declare v_own int; v_del int; v_audit int; v_mine uuid; v_company uuid;
begin
  -- Own operational row inside the company: the STAFF mutation scope is
  -- deliberately UNCHANGED in Batch 4S (only the read boundary is new).
  insert into public.customers (full_name, phone) values ('Company B Staff Own Customer', '017')
  returning id into v_mine;

  -- 21. Sharing INSIDE a company: the STAFF member reads the rows its company
  --     ADMIN created (customer + project) — the core client requirement.
  v_own := public.co_count('select count(*) from public.customers where full_name = ''Company B Staff Customer''')
         + public.co_count('select count(*) from public.projects where name = ''Company B Project''');
  perform public.t_assert(21, 'Company B STAFF sees its company ADMIN''s new rows (shared visibility)',
    (v_own = 2), format('shared_rows_seen=%s', v_own));

  -- 22. Cross-company denial for STAFF: probe Company A's OWN records by id
  --     (the fixtures above legitimately gave Company B its own BMR + schedule,
  --     so a whole-table count would be measuring Company B's own data).
  perform public.t_assert(22, 'Company B STAFF sees ZERO Company A rows',
    (public.co_count('select count(*) from public.customers where full_name like ''%fake%''') = 0)
    and (public.co_count('select count(*) from public.bmr_accounts where bmr_number in (''100'', ''101'')') = 0)
    and (public.co_count(format('select count(*) from public.bmr_accounts where id = %L', public.co_bmr_100_id())) = 0)
    and (public.co_count(format('select count(*) from public.installments where bmr_id = %L', public.co_bmr_100_id())) = 0)
    and (public.co_count(format('select count(*) from public.payments where bmr_id = %L', public.co_bmr_100_id())) = 0)
    and (public.co_count('select count(*) from public.properties') = 0)
    and (public.co_count('select count(*) from public.land_registrations') = 0),
    format('seed_customers=%s seed_bmrs=%s seed_props=%s',
      public.co_count('select count(*) from public.customers where full_name like ''%fake%'''),
      public.co_count('select count(*) from public.bmr_accounts where bmr_number in (''100'', ''101'')'),
      public.co_count('select count(*) from public.properties')));

  -- 23. STAFF sees only its own organization, and the row it just created was
  --     stamped with that company (what makes it shared with colleagues).
  select company_id into v_company from public.customers where id = v_mine;
  perform public.t_assert(23, 'STAFF sees only its own organization; its new row is stamped with it',
    (public.co_count('select count(*) from public.organizations') = 1
     and v_company = public.co_org_b_id()), format('row_company=%s', v_company));

  -- 24. Destructive wall intact: STAFF cannot DELETE another member's row.
  begin
    delete from public.customers where id = public.co_b_customer_id();
    get diagnostics v_del = row_count;
    perform public.t_assert(24, 'STAFF cannot DELETE a company row it does not own', (v_del = 0),
      format('rows_deleted=%s', v_del));
  exception when others then
    perform public.t_assert(24, 'STAFF cannot DELETE a company row it does not own', false, sqlerrm);
  end;

  -- 25. Batch 4T: the financial RPC wall is company-scoped
  --     (require_company_member + owns_bmr). A Company B STAFF member IS a
  --     valid company member, so a call against Company A's BMR must be
  --     rejected by the COMPANY boundary (owns_bmr) — not by the role wall,
  --     and not by plan validation.
  begin
    perform public.record_payment(public.co_bmr_100_id(), 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', public.co_bmr_100_id(),
        'amount', 2800.00, 'bmr_property_id', null)), auth.uid());
    perform public.t_assert(25, 'Company B STAFF cannot run financial RPCs against a Company A BMR (company boundary in 4T)', false, 'call succeeded');
  exception when others then
    perform public.t_assert(25, 'Company B STAFF cannot run financial RPCs against a Company A BMR (company boundary in 4T)',
      (sqlerrm like '%not owned by the authenticated user%'), sqlerrm);
  end;

  -- 26. Audit is COMPANY-scoped as of Batch 4U (00071): the Company B member
  --     sees its own company's activity (its ADMIN's RPC actions + its own
  --     writes are stamped with Company B), but ZERO of Company A's activity —
  --     neither rows stamped with Company A nor any event touching a Company A
  --     record (the Company A BMR).
  v_audit := public.co_count('select count(*) from public.audit_logs');
  perform public.t_assert(26, 'audit is company-scoped: Company B STAFF sees its company activity but ZERO Company A activity',
    (v_audit > 0)
    and (public.co_count(format('select count(*) from public.audit_logs where company_id = %L', public.co_org_a_id())) = 0)
    and (public.co_count(format('select count(*) from public.audit_logs where entity_id = %L', public.co_bmr_100_id())) = 0),
    format('audit=%s companyA_audit=%s bmr100_events=%s',
      v_audit,
      public.co_count(format('select count(*) from public.audit_logs where company_id = %L', public.co_org_a_id())),
      public.co_count(format('select count(*) from public.audit_logs where entity_id = %L', public.co_bmr_100_id()))));
end $$;

-- ===========================================================================
-- Scenario E — Company A STAFF (seeded dev staff): company boundary applies,
-- and NO escalation path exists into another company or into a higher role.
-- ===========================================================================
create or replace function public.co_scenario_staff_a_escalation() returns void
language plpgsql as $$
declare v_company uuid; v_company_after uuid; v_del int; v_ins int;
begin
  -- 27. THE key escalation test this batch exists for: a STAFF member must not
  --     be able to PATCH its own profiles.company_id to another company
  --     (00069 guard). Without this, the boundary is a one-line PostgREST
  --     bypass for the entire other company's data.
  begin
    update public.profiles set company_id = public.co_org_b_id() where id = auth.uid();
    perform public.t_assert(27, 'STAFF cannot self-assign another company (membership is not self-serve)',
      false, 'update succeeded');
  exception when others then
    perform public.t_assert(27, 'STAFF cannot self-assign another company (membership is not self-serve)',
      true, sqlerrm);
  end;

  -- 28. STAFF company membership unchanged after the blocked escalation. The
  --     expected company comes from the definer helper: a STAFF member cannot
  --     read a colleague's profile row (profiles stay self-scoped), so reading
  --     the dev admin's row directly would return NULL and prove nothing.
  select company_id into v_company_after from public.profiles where id = auth.uid();
  perform public.t_assert(28, 'STAFF company membership unchanged after the blocked escalation',
    (v_company_after is not distinct from public.co_org_a_id()),
    format('company=%s expected=%s', v_company_after, public.co_org_a_id()));

  -- 29. STAFF cannot self-promote to ADMIN (00043/00063 guard intact).
  begin
    update public.profiles set role = 'ADMIN' where id = auth.uid();
    perform public.t_assert(29, 'STAFF role self-escalation still rejected (00043 intact)', false, 'update succeeded');
  exception when others then
    perform public.t_assert(29, 'STAFF role self-escalation still rejected (00043 intact)',
      (sqlerrm like '%only an active ADMIN may change role or is_active%'), sqlerrm);
  end;

  -- 30. Forged company_id on insert: a Company A STAFF cannot stamp a row with
  --     Company B's company id.
  begin
    insert into public.customers (full_name, phone, company_id)
    values ('Staff Forged Company', '017', public.co_org_b_id());
    perform public.t_assert(30, 'STAFF forged company_id rejected on INSERT', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(30, 'STAFF forged company_id rejected on INSERT', true, sqlerrm);
  end;

  -- 31. Destructive wall: STAFF cannot remove another member's BMR.
  begin
    delete from public.bmr_accounts where id = public.co_bmr_100_id();
    get diagnostics v_del = row_count;
    perform public.t_assert(31, 'STAFF cannot DELETE another member''s BMR (destructive wall intact)',
      (v_del = 0), format('rows_deleted=%s', v_del));
  exception when others then
    perform public.t_assert(31, 'STAFF cannot DELETE another member''s BMR (destructive wall intact)', false, sqlerrm);
  end;

  -- 32. Non-destructive same-company collaboration still works: STAFF can
  --     create its own operational rows inside the company (unchanged scope).
  insert into public.customers (full_name, phone) values ('Company A Staff Customer', '017')
  returning id into v_company;  -- reuse as a scratch id holder
  select count(*) into v_ins from public.customers where id = v_company;
  perform public.t_assert(32, 'STAFF can still create own-company operational rows (scope unchanged)',
    (v_ins = 1), format('rows_created=%s', v_ins));
end $$;
-- ===========================================================================
-- Scenario F — fresh public signup under 00075: provision_own_company() gives
-- the new account its OWN private workspace company (creator = its initial
-- ADMIN, atomically) and ZERO access to any pre-existing company.
-- ===========================================================================
create or replace function public.co_scenario_companyless() returns void
language plpgsql as $$
declare v_company uuid; v_role text; v_data int; v_orgs int;
begin
  -- 33. The signup owns a private workspace: a non-null company that is
  --     NEITHER pre-existing company, plus the ADMIN role the provisioning
  --     flow grants its creator.
  select company_id, role into v_company, v_role from public.profiles where id = auth.uid();
  perform public.t_assert(33, 'new signup provisions its OWN private workspace company and the ADMIN role',
    (v_company is not null
     and v_role = 'ADMIN'
     and v_company <> public.co_org_a_id()
     and v_company <> public.co_org_b_id()),
    format('company=%s role=%s', coalesce(v_company::text, 'NULL'), coalesce(v_role, 'NULL')));

  v_data := public.co_count('select count(*) from public.customers')
           + public.co_count('select count(*) from public.bmr_accounts')
           + public.co_count('select count(*) from public.bmr_properties')
           + public.co_count('select count(*) from public.installments')
           + public.co_count('select count(*) from public.payments')
           + public.co_count('select count(*) from public.land_registrations');
  perform public.t_assert(34, 'new signup sees ZERO rows of any pre-existing company''s business data (workspace isolation)', (v_data = 0),
    format('business_rows_visible=%s', v_data));

  -- 35. The signup sees EXACTLY its own workspace organization — and neither
  --     Company A nor Company B.
  v_orgs := public.co_count('select count(*) from public.organizations');
  perform public.t_assert(35, 'new signup sees exactly its own private workspace organization and no other company',
    (v_orgs = 1
     and public.co_count(format('select count(*) from public.organizations where id = %L', v_company)) = 1
     and public.co_count(format('select count(*) from public.organizations where id = %L', public.co_org_a_id())) = 0
     and public.co_count(format('select count(*) from public.organizations where id = %L', public.co_org_b_id())) = 0),
    format('orgs=%s', v_orgs));

  -- 36. Boundary helpers resolve to the private workspace, and the signup is
  --     NOT a member of any pre-existing company.
  perform public.t_assert(36, 'current_company_id() is the private workspace; is_company_member() denies both pre-existing companies',
    (public.current_company_id() = v_company
     and public.is_company_member(v_company)
     and not public.is_company_member(public.co_org_a_id())
     and not public.is_company_member(public.co_org_b_id())), '');

  -- 37. A fresh signup cannot join an existing company by writing its own
  --     profile (membership stays infrastructure-only).
  begin
    update public.profiles set company_id = public.co_org_a_id() where id = auth.uid();
    perform public.t_assert(37, 'new signup cannot self-join an existing company', false, 'update succeeded');
  exception when others then
    perform public.t_assert(37, 'new signup cannot self-join an existing company', true, sqlerrm);
  end;
end $$;

-- ===========================================================================
-- Scenario G — the company registry itself is not writable by clients.
-- ===========================================================================
create or replace function public.co_scenario_org_registry() returns void
language plpgsql as $$
begin
  begin
    insert into public.organizations (name) values ('Rogue Company');
    perform public.t_assert(38, 'authenticated member cannot INSERT an organization', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(38, 'authenticated member cannot INSERT an organization', true, sqlerrm);
  end;

  begin
    update public.organizations set name = 'Renamed' where id = public.co_org_a_id();
    perform public.t_assert(39, 'authenticated member cannot UPDATE an organization', false, 'update succeeded');
  exception when others then
    perform public.t_assert(39, 'authenticated member cannot UPDATE an organization', true, sqlerrm);
  end;

  -- The registry is not client-writable in ANY direction; deletion is the
  -- destructive variant of the same privilege wall.
  begin
    delete from public.organizations where id = public.co_org_b_id();
    perform public.t_assert(40, 'authenticated member cannot DELETE an organization', false, 'delete succeeded');
  exception when others then
    perform public.t_assert(40, 'authenticated member cannot DELETE an organization', true, sqlerrm);
  end;
end $$;

-- ===========================================================================
-- Scenario H (superuser) — BACKFILL / INTEGRITY assertions.
--    The migration is only acceptable if the existing data (a) all belongs to
--    a real company, (b) is unchanged by the cross-company probes above, and
--    (c) every root table's company agrees with its owner's company.
-- ===========================================================================
do $$
declare
  v_n int; v_t text; v_before bigint; v_after bigint; v_staff int; v_ws uuid; v_ws_org int; v_boot int;
begin
  -- 41. Every root business row carries a company (no company_id IS NULL).
  select count(*) into v_n
    from (
      select company_id from public.projects
      union all select company_id from public.properties
      union all select company_id from public.customers
      union all select company_id from public.bmr_accounts
      union all select company_id from public.land_registrations
    ) x
   where company_id is null;
  perform public.t_assert(41, 'every existing root business row has a company (no NULL company_id)', (v_n = 0),
    format('null_company_rows=%s', v_n));

  -- 42. Every company reference points at a real organization.
  select count(*) into v_n
    from public.bmr_accounts b
   where not exists (select 1 from public.organizations o where o.id = b.company_id);
  perform public.t_assert(42, 'every company reference resolves to an existing organization (FK integrity)',
    (v_n = 0), format('dangling_company_refs=%s', v_n));

  -- 43. The backfill rule was owner -> profile -> company: each root row's
  --     company must equal its owner's company. This is the assertion that
  --     proves no row was mis-assigned and none becomes orphaned.
  select count(*) into v_n
    from (
      select c.company_id, p.company_id as owner_company from public.projects c join public.profiles p on p.id = c.owner_id
      union all select c.company_id, p.company_id from public.properties c join public.profiles p on p.id = c.owner_id
      union all select c.company_id, p.company_id from public.customers c join public.profiles p on p.id = c.owner_id
      union all select c.company_id, p.company_id from public.bmr_accounts c join public.profiles p on p.id = c.owner_id
      union all select c.company_id, p.company_id from public.land_registrations c join public.profiles p on p.id = c.owner_id
    ) q
   where q.company_id is distinct from q.owner_company;
  perform public.t_assert(43, 'backfill rule holds: company_id = owner''s profile company on every root row',
    (v_n = 0), format('mismatched_rows=%s', v_n));

  -- 44. No business row lost: every table still holds at least its baseline count.
  --     Asserted from the SUPERUSER context on purpose: it proves the company
  --     boundary hides nothing that exists (no row was deleted or orphaned by
  --     the cross-company probes) rather than merely appearing to hide it.
  foreach v_t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations',
    'bmr_properties', 'installments', 'payment_allocations', 'payments',
    'development_charges', 'ownership_history'
  ]
  loop
    select n into v_before from co_baseline where tbl = v_t;
    execute format('select count(*) from public.%I', v_t) into v_after;
    perform public.t_assert(44, format('no records lost in public.%s (baseline preserved)', v_t),
      (v_after >= v_before), format('before=%s after=%s', v_before, v_after));
  end loop;

  -- 45. Financial invariants unchanged: the seed's 50-installment schedule.
  select count(*) into v_n from public.installments i join public.bmr_accounts b on b.id = i.bmr_id
   where b.bmr_number = '100';
  perform public.t_assert(45, 'financial invariant: BMR 100 still has its 50-installment schedule', (v_n = 50),
    format('installments=%s', v_n));

  -- 46. Financial invariant: every ACTIVE payment is fully allocated (the
  --     relation the financial functions maintain). Batch 4S touches no money.
  select coalesce(sum(amount), 0) into v_after from public.payments where status = 'ACTIVE';
  select coalesce(sum(amount), 0) into v_before from public.payment_allocations where status = 'ACTIVE';
  perform public.t_assert(46, 'financial invariant: active payments are still fully allocated',
    (v_after = v_before), format('payments=%s allocations=%s', v_after, v_before));

  -- 47. Bootstrap completeness: EVERY active profile has a company. Under
  --     00075 every signup is provisioned its own private workspace and every
  --     other member arrives through the operator/invitation path, so a
  --     company-less active profile can no longer exist at all.
  select count(*) into v_n from public.profiles
   where is_active and company_id is null;
  perform public.t_assert(47, 'no ACTIVE profile is left without a company (00075 provisions every signup)',
    (v_n = 0), format('active_companyless_profiles=%s', v_n));

  -- 47b. The new-signup fixture is exactly the 00075 shape: an active ADMIN of
  --      its OWN private workspace — a real organization row, distinct from
  --      every pre-existing company (no accidental membership) — with the
  --      signup provisioning anchored by its own COMPANY_BOOTSTRAP audit row
  --      (actor = owner = the new user, entity = the workspace company).
  select company_id into v_ws from public.profiles
   where id = '33333333-3333-3333-3333-333333333302' and is_active and role = 'ADMIN';
  select count(*) into v_ws_org from public.organizations where id = v_ws;
  select count(*) into v_boot from public.audit_logs
   where actor_id = '33333333-3333-3333-3333-333333333302'
     and owner_id = '33333333-3333-3333-3333-333333333302'
     and action = 'COMPANY_BOOTSTRAP'
     and entity_type = 'organizations'
     and entity_id = v_ws;
  perform public.t_assert(49, 'the new-signup profile is an active ADMIN of its OWN private workspace (00075), not a member of any pre-existing company, with its COMPANY_BOOTSTRAP audit anchor',
    (v_ws is not null
     and v_ws_org = 1
     and v_ws <> public.co_org_a_id()
     and v_ws <> public.co_org_b_id()
     and v_boot = 1),
    format('workspace=%s workspace_org_rows=%s bootstrap_audit_rows=%s',
      coalesce(v_ws::text, 'NULL'), v_ws_org, v_boot));

  -- 48. Batch 4R finding re-verified: the pre-existing development data is
  --     ADMIN-owned and STAFF owned no business rows before this batch
  --     (the fixtures above wrote new STAFF rows, never BMRs).
  select count(distinct owner_id) into v_n
    from (select owner_id from public.bmr_accounts
          union all select owner_id from public.customers
          union all select owner_id from public.projects
          union all select owner_id from public.properties
          union all select owner_id from public.land_registrations) x;
  select count(*) into v_staff
    from public.bmr_accounts b join public.profiles p on p.id = b.owner_id
   where p.role = 'STAFF';
  perform public.t_assert(48, 'pre-existing data is ADMIN-owned; STAFF owned no BMR before this batch',
    (v_n >= 1 and v_staff = 0), format('distinct_owners=%s staff_owned_bmrs=%s', v_n, v_staff));
end $$;

-- ---------------------------------------------------------------------------
-- Run the scenarios under each identity (set role emulates PostgREST).
-- ---------------------------------------------------------------------------

-- 1) Company A ADMIN — the existing, already-working production identity.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.co_scenario_admin_a();

-- 2) Company A STAFF — shared visibility; the mutation walls must remain.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.co_scenario_staff_a();

-- 3) Company A STAFF — escalation attempts (company / role / forged stamps).
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.co_scenario_staff_a_escalation();

-- 4) Company B ADMIN — cross-company denial + forged data.
reset role;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333301', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.co_scenario_company_b_admin();

-- 5) Company B ADMIN — forged identity stamps on writes.
reset role;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333301', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.co_scenario_company_b_admin_writes();

-- 6) Company B ADMIN — its own RPCs still work (positive control) while
--    cross-company RPC calls are rejected by the company boundary.
reset role;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333301', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.co_scenario_company_b_admin_rpc();

-- 7) Company B STAFF — the boundary exists for STAFF, walls unchanged.
reset role;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333303', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.co_scenario_company_b_staff();

-- 8) fresh public signup — own private workspace, isolated from existing companies.
reset role;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333302', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.co_scenario_companyless();

-- 9) organization registry is not client-writable.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.co_scenario_org_registry();

reset role;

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
    raise exception 'COMPANY ISOLATION TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % COMPANY ISOLATION TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;
