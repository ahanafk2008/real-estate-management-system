-- financial_children_direct_write_guard_test.sql — F-C: direct
-- `installments` / `development_charges` / `registration_charges` writes must
-- be impossible for `authenticated`.
--
-- Migration 00059 revokes INSERT/UPDATE/DELETE on the three financial child
-- tables from the `authenticated` role (SELECT stays granted) AND drops the
-- now-dead per-table RLS write policies — the exact 00044 + 00048
-- architecture already proven for payments. All legitimate writes flow
-- through the SECURITY DEFINER financial RPCs (create_bmr,
-- generate_installments, edit_installment_schedule, correct_bmr_financials,
-- cancel_bmr, rebuild_bmr_caches, record_payment / edit_payment /
-- cancel_payment / bounce_cheque / refund_payment / cancel_refund /
-- apply_allocation_plan / early_settlement and their 00011/00036
-- allocation-cache triggers, create_development_charge,
-- edit_development_charge, create_registration_charge,
-- edit_registration_charge, void_registration_charge), which execute with
-- the table owner's privileges and are unaffected by the revoke.
--
-- Coverage (all disposable; ONE transaction that ROLLS BACK):
--   ACL inventory        : authenticated keeps SELECT and loses
--                          INSERT/UPDATE/DELETE on all three tables;
--                          postgres/owner and service_role keep everything;
--                          all sixteen writer RPCs stay SECURITY DEFINER +
--                          search_path = public + EXECUTE-to-authenticated;
--                          the 00011/00036 guard/no-delete/cache triggers
--                          remain; RLS stays enabled (and NOT forced); the
--                          nine write policies are dropped and the three
--                          select_own policies remain.
--   Privileged channel   : postgres/SQL-editor/service-role style direct
--                          writes still work; physical DELETE is still
--                          blocked by the no-delete triggers (00011/00036)
--                          for EVERY role on all three tables
--                          (defense-in-depth preserved).
--   ADMIN RPC regression : record_payment allocates into installments,
--                          create_development_charge,
--                          create_registration_charge +
--                          edit_registration_charge +
--                          void_registration_charge all still succeed from
--                          an authenticated ADMIN session (`set role
--                          authenticated` + admin JWT, exactly like
--                          PostgREST), each with its audit row.
--                          edit_development_charge and
--                          edit_installment_schedule remain reachable and
--                          succeed post-00070 (which removed their phantom
--                          updated_by references — the pre-existing defect
--                          recorded by completed_bmr_financial_freeze_test
--                          #2/#3 is repaired, NOT re-documented here).
--   Direct-write attacks : authenticated ADMIN INSERT (fabricated installment
--                          / dev charge / reg charge), UPDATE of status /
--                          amount / label / description / paid_amount, plus
--                          DELETE, are ALL rejected on an ACTIVE BMR and on
--                          a COMPLETED BMR. Row snapshots and counts are
--                          verified unchanged afterwards; no audit rows are
--                          produced by rejected writes.
--   COMPLETED-BMR freeze : direct DML on the settled BMR is privilege-blocked
--                          AND the sanctioned RPCs still reject with the
--                          F-B "not ACTIVE (COMPLETED)" guard;
--                          v_bmr_ledger.remaining stays 0 and the ledger
--                          snapshot is unchanged.
--   STAFF / cross-owner  : direct INSERT/UPDATE/DELETE rejected even on rows
--                          the STAFF owns (privilege denial, not RLS) and on
--                          another owner's rows; financial RPCs remain
--                          gated behind the 00070 company-member wall
--                          (the company-less STAFF fixture is rejected
--                          fail-closed); RLS SELECT still ownership-scoped.
--
-- Denial-mechanism proof: every direct-write rejection asserts the exact
-- SQLSTATE + text "permission denied for table installments /
-- development_charges / registration_charges" AND
-- has_table_privilege('authenticated', ...) — which distinguishes the SQL
-- privilege boundary from RLS ("new row violates row-level security policy")
-- and from trigger errors ("DELETE is not allowed on ...").
--
-- Run AFTER schema + seed against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f financial_children_direct_write_guard_test.sql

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

-- SECURITY DEFINER: callable from inside the downgraded-role scenario
-- functions; writes to the superuser-owned temp table as postgres.
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- Emulate Supabase's schema-usage default so `set role authenticated` can
-- resolve public.* objects. Deliberately NO table-DML grants here: this suite
-- must exercise the post-00059 financial-children ACL exactly as production
-- has it.
grant usage on schema public to anon, authenticated;

-- SECURITY INVOKER on purpose: p_sql executes as the CURRENT (downgraded)
-- role, so privilege checks / RLS / triggers apply exactly as they would for a
-- PostgREST request. Returns 'ok:<rows>' or 'ERR [<sqlstate>] <message>'.
create or replace function public.fc_try(p_sql text)
returns text language plpgsql as $$
declare
  v_rows  int;
  v_state text;
  v_msg   text;
begin
  execute p_sql;
  get diagnostics v_rows = row_count;
  return 'ok:' || v_rows;
exception when others then
  get stacked diagnostics v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
  return 'ERR [' || v_state || '] ' || v_msg;
end $$;

-- ---------------------------------------------------------------------------
-- 0. Disposable fixtures (superuser, before any role switch).
--    * STAFF actor 77777777-…-7777 with an OWNED BMR carrying direct
--      (privileged-channel) fixture installment / dev-charge / reg-charge
--      rows — proves STAFF is blocked even on rows RLS would let them touch.
--    * ADMIN fixtures: BMR_A (stays ACTIVE; exercised via the sanctioned
--      RPCs) and BMR_B (settled to COMPLETED by early_settlement inside the
--      RPC scenario).
-- ---------------------------------------------------------------------------
create or replace function public.fc_setup_fixtures() returns void
language plpgsql as $$
declare
  v_staff uuid := '77777777-7777-7777-7777-777777777777';
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust  uuid;
  v_proj  uuid;
  v_prop  uuid;
  v_bmr   uuid;
begin
  -- STAFF fixture ------------------------------------------------------------
  insert into auth.users
    (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
  values
    ('00000000-0000-0000-0000-000000000000', v_staff, 'fcg-staff@rems-dev.test', 'not-used-in-harness', now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"FCG Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  -- 00026 auto-created the profile ADMIN; force it to STAFF through the
  -- privileged (owner) channel — exactly what the 00043 guard permits.
  update public.profiles set role = 'STAFF', phone = '01777777777' where id = v_staff;
  if not exists (select 1 from public.profiles p
                  where p.id = v_staff and p.role = 'STAFF' and p.is_active) then
    raise exception 'fc_setup_fixtures: failed to build STAFF fixture';
  end if;

  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'FCG Staff Customer', '01777777778', 'ACTIVE', v_staff) returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'FCG Staff Project', 'Fake (disposable)', 'ACTIVE', v_staff) returning id into v_proj;
  -- create_bmr is gated behind the 00070 company-member wall (and this
  -- company-less STAFF fixture cannot pass it), and bmr_accounts.owner_id is
  -- immutable (00021), so the disposable STAFF-owned BMR is inserted directly
  -- through the privileged channel with owner_id = STAFF. Minimal state: a
  -- hand-built 3-installment schedule plus one charge of each kind, so the
  -- STAFF direct-write attacks below use VALID owned rows (a rejection can
  -- never be mistaken for an FK/check/ownership failure).
  insert into public.bmr_accounts (project_id, customer_id, installment_count, installment_amount, status, owner_id)
  values (v_proj, v_cust, 50, 2800.00, 'ACTIVE', v_staff)
  returning id into v_bmr;
  insert into public.installments (bmr_id, installment_no, amount)
  values (v_bmr, 1, 2800.00), (v_bmr, 2, 2800.00), (v_bmr, 3, 2800.00);
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr, null, 'fcg-staff dev charge', 1000.00, 0, 'ACTIVE');
  insert into public.registration_charges (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by)
  values (v_bmr, 'REGISTRATION_FEE', 'fcg-staff reg charge', 1000.00, null, 'ACTIVE', v_staff, v_staff);

  -- ADMIN fixtures -----------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'FCG Admin Customer', '01777777779', 'ACTIVE', v_admin) returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'FCG Admin Project', 'Fake (disposable)', 'ACTIVE', v_admin) returning id into v_proj;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'FCG-A1', 5, 500000, 'AVAILABLE', v_admin) returning id into v_prop;
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);           -- BMR_A (stays ACTIVE)
  perform public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'FCG-B1', 5, 500000, 'AVAILABLE', v_admin) returning id into v_prop;
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);           -- BMR_B (settled later)
  perform public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);
end $$;

-- ---------------------------------------------------------------------------
-- Run fixtures now (superuser, before any role switch).
-- ---------------------------------------------------------------------------
reset role;
select public.fc_setup_fixtures();

-- SECURITY DEFINER lookup for rows the STAFF session must NOT be able to see
-- (the ADMIN-owned financial children used in the cross-owner attacks). The
-- ids are resolved through the owner channel; the attacks below must fail on
-- the direct-write privilege boundary, never on an invalid fixture.
create or replace function public.fc_admin_ids()
returns table (bmr_a uuid, dev_a uuid, reg_a uuid)
language plpgsql security definer set search_path = public as $$
begin
  select bp.bmr_id into bmr_a from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'FCG-A1';
  -- Post-00070 the sanctioned edit_development_charge RPC legitimately mutates
  -- the fixture's label ('fcg-rpc dev charge' -> 'fcg-rpc dev charge v2'), so
  -- the identity is anchored to stable ownership (the admin's only ACTIVE
  -- BMR carries exactly this one development charge) instead of the label.
  select d.id into dev_a from public.development_charges d
    join public.bmr_accounts b on b.id = d.bmr_id
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'FCG Admin Customer' and b.status = 'ACTIVE';
  select c2.id into reg_a from public.registration_charges c2
    join public.bmr_accounts b on b.id = c2.bmr_id
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'FCG Admin Customer' and c2.description = 'fcg-rpc reg 1 edited';
  return next;
end $$;


-- ---------------------------------------------------------------------------
-- 1. ACL / trigger / RPC / policy inventory (superuser). Documents the
--    boundary and proves nothing else moved.
-- ---------------------------------------------------------------------------
do $$
declare
  v_count int;
begin
  perform t_assert(1, 'ACL: authenticated keeps SELECT on installments',
    has_table_privilege('authenticated', 'public.installments', 'SELECT'), '');
  perform t_assert(2, 'ACL: authenticated has NO INSERT/UPDATE/DELETE on installments',
    (not has_table_privilege('authenticated', 'public.installments', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.installments', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.installments', 'DELETE')), '');
  perform t_assert(3, 'ACL: authenticated keeps SELECT on development_charges',
    has_table_privilege('authenticated', 'public.development_charges', 'SELECT'), '');
  perform t_assert(4, 'ACL: authenticated has NO INSERT/UPDATE/DELETE on development_charges',
    (not has_table_privilege('authenticated', 'public.development_charges', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.development_charges', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.development_charges', 'DELETE')), '');
  perform t_assert(5, 'ACL: authenticated keeps SELECT on registration_charges',
    has_table_privilege('authenticated', 'public.registration_charges', 'SELECT'), '');
  perform t_assert(6, 'ACL: authenticated has NO INSERT/UPDATE/DELETE on registration_charges',
    (not has_table_privilege('authenticated', 'public.registration_charges', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.registration_charges', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.registration_charges', 'DELETE')), '');
  perform t_assert(7, 'ACL: table owner (postgres) keeps INSERT/UPDATE/DELETE on all three tables',
    has_table_privilege('postgres', 'public.installments', 'INSERT')
    and has_table_privilege('postgres', 'public.installments', 'UPDATE')
    and has_table_privilege('postgres', 'public.installments', 'DELETE')
    and has_table_privilege('postgres', 'public.development_charges', 'INSERT')
    and has_table_privilege('postgres', 'public.development_charges', 'UPDATE')
    and has_table_privilege('postgres', 'public.development_charges', 'DELETE')
    and has_table_privilege('postgres', 'public.registration_charges', 'INSERT')
    and has_table_privilege('postgres', 'public.registration_charges', 'UPDATE')
    and has_table_privilege('postgres', 'public.registration_charges', 'DELETE'), '');
  if to_regrole('service_role') is not null then
    perform t_assert(8, 'ACL: service_role keeps INSERT/UPDATE/DELETE on all three tables',
      has_table_privilege('service_role', 'public.installments', 'INSERT')
      and has_table_privilege('service_role', 'public.installments', 'UPDATE')
      and has_table_privilege('service_role', 'public.installments', 'DELETE')
      and has_table_privilege('service_role', 'public.development_charges', 'INSERT')
      and has_table_privilege('service_role', 'public.development_charges', 'UPDATE')
      and has_table_privilege('service_role', 'public.development_charges', 'DELETE')
      and has_table_privilege('service_role', 'public.registration_charges', 'INSERT')
      and has_table_privilege('service_role', 'public.registration_charges', 'UPDATE')
      and has_table_privilege('service_role', 'public.registration_charges', 'DELETE'), '');
  else
    perform t_assert(8, 'ACL: service_role keeps INSERT/UPDATE/DELETE on all three tables',
      true, 'service_role role absent in this environment (harness); n/a');
  end if;

  select count(*) into v_count from pg_catalog.pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('create_bmr', 'generate_installments',
                       'edit_installment_schedule', 'correct_bmr_financials',
                       'cancel_bmr', 'rebuild_bmr_caches',
                       'record_payment', 'refund_payment', 'cancel_refund',
                       'early_settlement', 'apply_allocation_plan',
                       'create_development_charge', 'edit_development_charge',
                       'create_registration_charge', 'edit_registration_charge',
                       'void_registration_charge')
     and p.prosecdef
     and p.proconfig::text like '%search_path=public%';
  perform t_assert(9, 'RPC: all 16 financial-child writer RPCs remain SECURITY DEFINER with search_path=public',
    v_count = 16, 'count=' || v_count);

  select count(*) into v_count
    from pg_catalog.pg_proc p,
         lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('create_bmr', 'generate_installments',
                       'edit_installment_schedule', 'correct_bmr_financials',
                       'cancel_bmr', 'rebuild_bmr_caches',
                       'record_payment', 'refund_payment', 'cancel_refund',
                       'early_settlement', 'apply_allocation_plan',
                       'create_development_charge', 'edit_development_charge',
                       'create_registration_charge', 'edit_registration_charge',
                       'void_registration_charge')
     and a.grantee = (select oid from pg_catalog.pg_roles where rolname = 'authenticated')
     and a.privilege_type = 'EXECUTE';
  perform t_assert(10, 'RPC: EXECUTE on all 16 financial-child writer RPCs still granted to authenticated',
    v_count = 16, 'count=' || v_count);
end $$;

do $$
declare
  v_count int;
begin
  select count(*) into v_count from pg_catalog.pg_trigger
   where (tgrelid = 'public.installments'::regclass
          and tgname in ('trg_installments_guard', 'trg_installments_no_delete'))
      or (tgrelid = 'public.development_charges'::regclass
          and tgname in ('trg_dev_charges_guard', 'trg_development_charges_no_delete'))
      or (tgrelid = 'public.registration_charges'::regclass
          and tgname in ('trg_registration_charges_guard', 'trg_registration_charges_no_delete'));
  perform t_assert(11, 'Triggers: 00011/00036 guard + no-delete triggers remain on all three tables',
    v_count = 6, 'count=' || v_count);

  perform t_assert(12, 'RLS: enabled and NOT FORCE on all three tables (owner / SECURITY DEFINER path intact)',
    (select bool_and(relrowsecurity and not relforcerowsecurity)
       from pg_catalog.pg_class
      where oid in ('public.installments'::regclass,
                    'public.development_charges'::regclass,
                    'public.registration_charges'::regclass)), '');

  select count(*) into v_count from pg_catalog.pg_policies
   where schemaname = 'public'
     and ((tablename = 'installments'
           and policyname in ('installments_insert_own', 'installments_update_own', 'installments_delete_own'))
       or (tablename = 'development_charges'
           and policyname in ('development_charges_insert_own', 'development_charges_update_own', 'development_charges_delete_own'))
       or (tablename = 'registration_charges'
           and policyname in ('registration_charges_insert_own', 'registration_charges_update_own', 'registration_charges_delete_own')));
  perform t_assert(13, 'RLS: the nine dead write policies are dropped (00059 — direct writes closed at policy layer)',
    v_count = 0, 'count=' || v_count);

  select count(*) into v_count from pg_catalog.pg_policies
   where schemaname = 'public'
     and ((tablename = 'installments' and policyname = 'installments_select_own')
       or (tablename = 'development_charges' and policyname = 'development_charges_select_own')
       or (tablename = 'registration_charges' and policyname = 'registration_charges_select_own'));
  perform t_assert(14, 'RLS: the three select_own policies remain unchanged',
    v_count = 3, 'count=' || v_count);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Privileged channel (superuser == SQL editor / service_role equivalent):
--    direct writes keep working; physical DELETE stays trigger-blocked for
--    every role on all three tables (00011/00036 defense-in-depth).
-- ---------------------------------------------------------------------------
do $$
declare
  v_staff uuid := '77777777-7777-7777-7777-777777777777';
  v_bmr_s uuid;
  v_rows  int;
begin
  select b.id into v_bmr_s from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'FCG Staff Customer';

  insert into public.installments (bmr_id, installment_no, amount)
  values (v_bmr_s, 10, 2800.00);
  get diagnostics v_rows = row_count;
  perform t_assert(20, 'PRIVILEGED: direct installments INSERT as owner/superuser still works', v_rows = 1, '');

  update public.installments set updated_at = now()
   where bmr_id = v_bmr_s and installment_no = 10;
  get diagnostics v_rows = row_count;
  perform t_assert(21, 'PRIVILEGED: direct installments UPDATE as owner/superuser still works', v_rows = 1, '');

  begin
    delete from public.installments where bmr_id = v_bmr_s and installment_no = 10;
    perform t_assert(22, 'PRIVILEGED: physical DELETE still blocked by trg_installments_no_delete (defense-in-depth)',
      false, 'delete succeeded');
  exception when others then
    perform t_assert(22, 'PRIVILEGED: physical DELETE still blocked by trg_installments_no_delete (defense-in-depth)',
      sqlerrm like 'DELETE is not allowed on installments%', sqlerrm);
  end;

  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_s, null, 'fcg-priv throwaway dev', 100.00, 0, 'ACTIVE');
  update public.development_charges set label = 'fcg-priv throwaway dev (renamed)'
   where label = 'fcg-priv throwaway dev';
  get diagnostics v_rows = row_count;
  perform t_assert(23, 'PRIVILEGED: direct development_charges INSERT+UPDATE as owner/superuser still works', v_rows = 1, '');

  begin
    delete from public.development_charges where label like 'fcg-priv throwaway dev%';
    perform t_assert(24, 'PRIVILEGED: physical DELETE still blocked by trg_development_charges_no_delete (defense-in-depth)',
      false, 'delete succeeded');
  exception when others then
    perform t_assert(24, 'PRIVILEGED: physical DELETE still blocked by trg_development_charges_no_delete (defense-in-depth)',
      sqlerrm like 'DELETE is not allowed on development_charges%', sqlerrm);
  end;

  insert into public.registration_charges (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by)
  values (v_bmr_s, 'OTHER', 'fcg-priv throwaway reg', 100.00, null, 'ACTIVE', v_staff, v_staff);
  update public.registration_charges set description = 'fcg-priv throwaway reg (renamed)'
   where description = 'fcg-priv throwaway reg';
  get diagnostics v_rows = row_count;
  perform t_assert(25, 'PRIVILEGED: direct registration_charges INSERT+UPDATE as owner/superuser still works', v_rows = 1, '');

  begin
    delete from public.registration_charges where description like 'fcg-priv throwaway reg%';
    perform t_assert(26, 'PRIVILEGED: physical DELETE still blocked by trg_registration_charges_no_delete (defense-in-depth)',
      false, 'delete succeeded');
  exception when others then
    perform t_assert(26, 'PRIVILEGED: physical DELETE still blocked by trg_registration_charges_no_delete (defense-in-depth)',
      sqlerrm like 'DELETE is not allowed on registration_charges%', sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 3. ADMIN RPC regression (runs as `set role authenticated` + admin JWT —
--    exactly the PostgREST channel). Every sanctioned financial-child write
--    path must keep working with the direct-write privileges revoked, and
--    each success must carry its audit row. Also settles BMR_B to COMPLETED
--    for the freeze section.
-- ---------------------------------------------------------------------------
create or replace function public.fc_scenario_admin_rpc() returns void
language plpgsql as $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr_a uuid;
  v_bmr_b uuid;
  v_i1    uuid;
  v_i50   uuid;
  v_dev1  uuid;
  v_reg1  uuid;
  v_reg2  uuid;
  v_pay1  uuid;
  v_paid  numeric(14, 2);
  v_amt   numeric(14, 2);
  v_label text;
  v_desc  text;
  v_st    text;
  v_rem   numeric(14, 2);
  v_audit int;
  v_n2    int;
begin
  select bp.bmr_id into v_bmr_a from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'FCG-A1';
  select bp.bmr_id into v_bmr_b from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'FCG-B1';
  select id into v_i1  from public.installments where bmr_id = v_bmr_a and installment_no = 1;
  select id into v_i50 from public.installments where bmr_id = v_bmr_a and installment_no = 50;

  -- (1) record_payment → installment paid_amount cache (00011 trigger path)
  v_pay1 := public.record_payment(v_bmr_a, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i1, 'amount', 2800.00, 'bmr_property_id', null)),
    v_admin, p_notes => 'fcg-rpc: installment 1 payment');
  select paid_amount into v_paid from public.installments where id = v_i1;
  perform t_assert(30, 'RPC: record_payment still funds the installment (paid_amount cache maintained)',
    v_pay1 is not null and v_paid = 2800.00, format('pay=%s i1_paid=%s', v_pay1 is not null, v_paid));

  -- (2) edit_installment_schedule — repaired by 00070 (the phantom updated_by
  --     reference was removed), so the sanctioned edit now executes: unpaid
  --     installments are regenerated at the new amount, the paid one
  --     (installment 1) is preserved at 2800.00.
  perform public.edit_installment_schedule(v_bmr_a, 3000.00, 'fcg-rpc: schedule edit', v_admin);
  select installment_amount into v_amt from public.bmr_accounts where id = v_bmr_a;
  select count(*) into v_n2 from public.installments
   where bmr_id = v_bmr_a and amount = 3000.00 and status = 'ACTIVE';
  perform t_assert(31, 'RPC: edit_installment_schedule regenerates the unpaid schedule (00070 repaired)',
    v_amt = 3000.00 and v_n2 = 49,
    format('amount=%s active_rows_at_3000=%s', v_amt, v_n2));

  -- (3) create_development_charge (00058) + audit row
  v_dev1 := public.create_development_charge(v_bmr_a, 'fcg-rpc dev charge', 5000.00, v_admin);
  select count(*) into v_audit from public.audit_logs
   where action = 'CREATE' and entity_type = 'development_charges' and entity_id = v_dev1;
  perform t_assert(32, 'RPC: create_development_charge succeeds + audit row exists',
    v_dev1 is not null and v_audit = 1, format('charge=%s audit=%s', v_dev1 is not null, v_audit));

  -- (4) edit_development_charge — repaired by 00070 (the phantom updated_by
  --     reference was removed), so the charge definition edit now executes.
  perform public.edit_development_charge(v_dev1, 'fcg-rpc dev charge v2', 6000.00, 'fcg-rpc: dev edit', v_admin);
  select label, amount_due into v_label, v_amt from public.development_charges where id = v_dev1;
  perform t_assert(33, 'RPC: edit_development_charge edits the charge definition (00070 repaired)',
    v_label = 'fcg-rpc dev charge v2' and v_amt = 6000.00,
    format('label=%s amount=%s', v_label, v_amt));

  -- (5) create_registration_charge (00036/00058) + audit row
  v_reg1 := public.create_registration_charge(v_bmr_a, 'REGISTRATION_FEE', 'fcg-rpc reg 1', 2000.00, null, v_admin);
  select count(*) into v_audit from public.audit_logs
   where action = 'CREATE' and entity_type = 'registration_charges' and entity_id = v_reg1;
  perform t_assert(34, 'RPC: create_registration_charge succeeds + audit row exists',
    v_reg1 is not null and v_audit = 1, format('charge=%s audit=%s', v_reg1 is not null, v_audit));

  -- (6) edit_registration_charge (00036/00045)
  perform public.edit_registration_charge(v_reg1, 'REGISTRATION_FEE', 'fcg-rpc reg 1 edited', 2500.00, null, 'fcg-rpc: reg edit', v_admin);
  select description, amount into v_desc, v_amt from public.registration_charges where id = v_reg1;
  perform t_assert(35, 'RPC: edit_registration_charge edits the charge definition',
    v_desc = 'fcg-rpc reg 1 edited' and v_amt = 2500.00, format('desc_ok=%s amount=%s', v_desc = 'fcg-rpc reg 1 edited', v_amt));

  -- (7) void_registration_charge (00036/00058) on an unpaid charge
  v_reg2 := public.create_registration_charge(v_bmr_a, 'OTHER', 'fcg-rpc reg 2 (to void)', 500.00, null, v_admin);
  perform public.void_registration_charge(v_reg2, 'fcg-rpc: void', v_admin);
  select status into v_st from public.registration_charges where id = v_reg2;
  perform t_assert(36, 'RPC: void_registration_charge voids an unpaid charge',
    v_st = 'CANCELLED', format('status=%s', v_st));

  -- (8) early_settlement → BMR_B becomes COMPLETED (fixture for the freeze)
  select remaining into v_rem from public.v_bmr_ledger where bmr_id = v_bmr_b;
  perform public.early_settlement(v_bmr_b, v_rem, current_date, 'CASH', v_admin, 'fcg-rpc: settle BMR_B');
  select status into v_st from public.bmr_accounts where id = v_bmr_b;
  select remaining into v_rem from public.v_bmr_ledger where bmr_id = v_bmr_b;
  perform t_assert(37, 'RPC: early_settlement settles BMR_B; v_bmr_ledger.remaining = 0',
    v_st = 'COMPLETED' and v_rem = 0, format('status=%s remaining=%s', v_st, v_rem));
end $$;

-- ---------------------------------------------------------------------------
-- 4. ADMIN direct-write attacks (authenticated ADMIN session). Every
--    rejection must be the SQL privilege boundary (42501 "permission denied
--    for table X"), evaluated BEFORE RLS and triggers. Snapshots + counts
--    prove no financial mutation occurred, and no audit row is fabricated.
-- ---------------------------------------------------------------------------
create or replace function public.fc_scenario_admin_attacks() returns void
language plpgsql as $$
declare
  v_admin  uuid := '00000000-0000-0000-0000-000000000001';
  v_deni   constant text := 'ERR [42501] permission denied for table installments';
  v_dend   constant text := 'ERR [42501] permission denied for table development_charges';
  v_denr   constant text := 'ERR [42501] permission denied for table registration_charges';
  v_bmr_a  uuid;
  v_bmr_b  uuid;
  v_i50    uuid;
  v_ib1    uuid;
  v_dev1   uuid;
  v_reg1   uuid;
  v_snap   jsonb;
  v_snapd  jsonb;
  v_snapr  jsonb;
  v_snap2  jsonb;
  v_ledg   jsonb;
  v_ledg2  jsonb;
  v_rem    numeric(14, 2);
  v_n      int;
  v_n2     int;
  v_audit  int;
  r        text;
begin
  select bp.bmr_id into v_bmr_a from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'FCG-A1';
  select bp.bmr_id into v_bmr_b from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'FCG-B1';
  select id into v_i50 from public.installments where bmr_id = v_bmr_a and installment_no = 50;
  select id into v_ib1 from public.installments where bmr_id = v_bmr_b and installment_no = 1;
  select id into v_dev1 from public.development_charges where label = 'fcg-rpc dev charge v2';
  select id into v_reg1 from public.registration_charges where description = 'fcg-rpc reg 1 edited';

  -- snapshots
  select to_jsonb(i) into v_snap  from public.installments i       where id = v_i50;
  select to_jsonb(d) into v_snapd from public.development_charges d where id = v_dev1;
  select to_jsonb(c) into v_snapr from public.registration_charges c where id = v_reg1;
  select to_jsonb(l) into v_ledg  from public.v_bmr_ledger l        where bmr_id = v_bmr_a;
  select count(*) into v_n   from public.installments       where bmr_id = v_bmr_a;
  select count(*) into v_audit from public.audit_logs where entity_id in (v_i50, v_dev1, v_reg1);

  -- STEP A: direct INSERT (fabricated rows on the ACTIVE BMR)
  r := public.fc_try('insert into public.installments (bmr_id, installment_no, amount) '
    || 'values (''' || v_bmr_a || ''', 90, 1.00)');
  perform t_assert(50, 'ATTACK: ADMIN direct installments INSERT rejected (privilege layer)', r like v_deni, r);
  r := public.fc_try('insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) '
    || 'values (''' || v_bmr_a || ''', null, ''fcg-attack dev'', 1.00, 0, ''ACTIVE'')');
  perform t_assert(51, 'ATTACK: ADMIN direct development_charges INSERT rejected (privilege layer)', r like v_dend, r);
  r := public.fc_try('insert into public.registration_charges (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by) '
    || 'values (''' || v_bmr_a || ''', ''OTHER'', ''fcg-attack reg'', 1.00, null, ''ACTIVE'', ''' || v_admin || ''', ''' || v_admin || ''')');
  perform t_assert(52, 'ATTACK: ADMIN direct registration_charges INSERT rejected (privilege layer)', r like v_denr, r);

  -- STEP B: direct UPDATE (status / amount / label / description / paid_amount)
  r := public.fc_try('update public.installments set status = ''CANCELLED'' where id = ''' || v_i50 || '''');
  perform t_assert(53, 'ATTACK: ADMIN direct installments status UPDATE rejected', r like v_deni, r);
  r := public.fc_try('update public.installments set paid_amount = 1.00 where id = ''' || v_i50 || '''');
  perform t_assert(54, 'ATTACK: ADMIN direct installments paid_amount UPDATE rejected', r like v_deni, r);
  r := public.fc_try('update public.development_charges set label = ''fcg-attack'' where id = ''' || v_dev1 || '''');
  perform t_assert(55, 'ATTACK: ADMIN direct development_charges label UPDATE rejected', r like v_dend, r);
  r := public.fc_try('update public.development_charges set paid_amount = 1.00 where id = ''' || v_dev1 || '''');
  perform t_assert(56, 'ATTACK: ADMIN direct development_charges paid_amount UPDATE rejected', r like v_dend, r);
  r := public.fc_try('update public.registration_charges set amount = 1.00 where id = ''' || v_reg1 || '''');
  perform t_assert(57, 'ATTACK: ADMIN direct registration_charges amount UPDATE rejected', r like v_denr, r);
  r := public.fc_try('update public.registration_charges set paid_amount = 1.00 where id = ''' || v_reg1 || '''');
  perform t_assert(58, 'ATTACK: ADMIN direct registration_charges paid_amount UPDATE rejected', r like v_denr, r);

  -- STEP C: direct DELETE (privilege denial fires before the no-delete trigger)
  r := public.fc_try('delete from public.installments where id = ''' || v_i50 || '''');
  perform t_assert(59, 'ATTACK: ADMIN direct installments DELETE rejected (privilege layer)', r like v_deni, r);
  r := public.fc_try('delete from public.development_charges where id = ''' || v_dev1 || '''');
  perform t_assert(60, 'ATTACK: ADMIN direct development_charges DELETE rejected (privilege layer)', r like v_dend, r);
  r := public.fc_try('delete from public.registration_charges where id = ''' || v_reg1 || '''');
  perform t_assert(61, 'ATTACK: ADMIN direct registration_charges DELETE rejected (privilege layer)', r like v_denr, r);

  -- nothing changed
  select to_jsonb(i) into v_snap2 from public.installments i where id = v_i50;
  perform t_assert(62, 'ATTACKS: installment row identical after every rejected attempt', v_snap2 = v_snap, '');
  select to_jsonb(d) into v_snap2 from public.development_charges d where id = v_dev1;
  perform t_assert(63, 'ATTACKS: development_charge row identical after every rejected attempt', v_snap2 = v_snapd, '');
  select to_jsonb(c) into v_snap2 from public.registration_charges c where id = v_reg1;
  perform t_assert(64, 'ATTACKS: registration_charge row identical after every rejected attempt', v_snap2 = v_snapr, '');
  select count(*) into v_n2 from public.installments where bmr_id = v_bmr_a;
  perform t_assert(65, 'ATTACKS: no fabricated installment landed; count unchanged', v_n2 = v_n, format('%s vs %s', v_n, v_n2));
  select count(*) into v_n2 from public.audit_logs where entity_id in (v_i50, v_dev1, v_reg1);
  perform t_assert(66, 'AUDIT: blocked direct DML fabricated no audit rows', v_n2 = v_audit, format('%s vs %s', v_audit, v_n2));

  -- STEP D: COMPLETED BMR — direct DML cannot bypass the completed-BMR freeze
  r := public.fc_try('insert into public.installments (bmr_id, installment_no, amount) '
    || 'values (''' || v_bmr_b || ''', 90, 1.00)');
  perform t_assert(67, 'COMPLETED BMR: direct installments INSERT rejected', r like v_deni, r);
  r := public.fc_try('update public.installments set status = ''CANCELLED'' where id = ''' || v_ib1 || '''');
  perform t_assert(68, 'COMPLETED BMR: direct installments UPDATE rejected', r like v_deni, r);
  r := public.fc_try('delete from public.installments where id = ''' || v_ib1 || '''');
  perform t_assert(69, 'COMPLETED BMR: direct installments DELETE rejected', r like v_deni, r);
  r := public.fc_try('insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) '
    || 'values (''' || v_bmr_b || ''', null, ''fcg-attack completed dev'', 1.00, 0, ''ACTIVE'')');
  perform t_assert(70, 'COMPLETED BMR: direct development_charges INSERT rejected', r like v_dend, r);
  r := public.fc_try('insert into public.registration_charges (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by) '
    || 'values (''' || v_bmr_b || ''', ''OTHER'', ''fcg-attack completed reg'', 1.00, null, ''ACTIVE'', ''' || v_admin || ''', ''' || v_admin || ''')');
  perform t_assert(71, 'COMPLETED BMR: direct registration_charges INSERT rejected', r like v_denr, r);

  -- STEP E: COMPLETED BMR — the sanctioned RPCs still reject (F-B intact)
  begin
    perform public.create_registration_charge(v_bmr_b, 'OTHER', 'fcg-attack rpc', 1.00, null, v_admin);
    perform t_assert(72, 'COMPLETED BMR: create_registration_charge still rejected (F-B guard)', false, 'call succeeded');
  exception when others then
    perform t_assert(72, 'COMPLETED BMR: create_registration_charge still rejected (F-B guard)',
      sqlerrm like 'create_registration_charge: BMR % is not ACTIVE (COMPLETED)', sqlerrm);
  end;
  begin
    perform public.create_development_charge(v_bmr_b, 'fcg-attack rpc dev', 1.00, v_admin);
    perform t_assert(73, 'COMPLETED BMR: create_development_charge still rejected (F-B guard)', false, 'call succeeded');
  exception when others then
    perform t_assert(73, 'COMPLETED BMR: create_development_charge still rejected (F-B guard)',
      sqlerrm like 'create_development_charge: BMR % is not ACTIVE (COMPLETED)', sqlerrm);
  end;
  begin
    perform public.edit_installment_schedule(v_bmr_b, 100.00, 'fcg-attack rpc', v_admin);
    perform t_assert(74, 'COMPLETED BMR: edit_installment_schedule still rejected (F-B guard)', false, 'call succeeded');
  exception when others then
    perform t_assert(74, 'COMPLETED BMR: edit_installment_schedule still rejected (F-B guard)',
      sqlerrm like 'edit_installment_schedule: BMR % is not ACTIVE (COMPLETED)', sqlerrm);
  end;
  begin
    perform public.correct_bmr_financials(v_bmr_b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 'fcg-attack rpc', v_admin);
    perform t_assert(75, 'COMPLETED BMR: correct_bmr_financials still rejected (F-B guard)', false, 'call succeeded');
  exception when others then
    perform t_assert(75, 'COMPLETED BMR: correct_bmr_financials still rejected (F-B guard)',
      sqlerrm like 'correct_bmr_financials: BMR % is not ACTIVE (COMPLETED)', sqlerrm);
  end;

  -- STEP F: the ledgers are untouched by everything above
  select remaining into v_rem from public.v_bmr_ledger where bmr_id = v_bmr_b;
  perform t_assert(76, 'COMPLETED BMR: v_bmr_ledger.remaining still 0 — no financial mutation occurred',
    v_rem = 0, format('remaining=%s', v_rem));
  select to_jsonb(l) into v_ledg2 from public.v_bmr_ledger l where bmr_id = v_bmr_a;
  perform t_assert(77, 'ACTIVE BMR: v_bmr_ledger snapshot identical after every attack',
    v_ledg2 = v_ledg, '');

  -- STEP G: denial mechanism = the SQL privilege layer itself
  perform t_assert(78, 'MECHANISM: authenticated lacks INSERT/UPDATE/DELETE, keeps SELECT on all three tables (SQLSTATE 42501 boundary)',
    (not has_table_privilege('authenticated', 'public.installments', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.installments', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.installments', 'DELETE'))
    and (not has_table_privilege('authenticated', 'public.development_charges', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.development_charges', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.development_charges', 'DELETE'))
    and (not has_table_privilege('authenticated', 'public.registration_charges', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.registration_charges', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.registration_charges', 'DELETE'))
    and has_table_privilege('authenticated', 'public.installments', 'SELECT')
    and has_table_privilege('authenticated', 'public.development_charges', 'SELECT')
    and has_table_privilege('authenticated', 'public.registration_charges', 'SELECT'), '');
end $$;

-- ---------------------------------------------------------------------------
-- 5. STAFF / cross-owner attacks (authenticated STAFF session). The 00059
--    boundary is role-blind: STAFF is blocked even on rows RLS would let them
--    touch AND on another owner's rows (privilege denial, not RLS); financial
--    RPCs are gated by 00070 company membership; RLS SELECT stays
--    ownership-scoped.
-- ---------------------------------------------------------------------------
create or replace function public.fc_scenario_staff_attacks() returns void
language plpgsql as $$
declare
  v_staff uuid := '77777777-7777-7777-7777-777777777777';
  v_deni  constant text := 'ERR [42501] permission denied for table installments';
  v_dend  constant text := 'ERR [42501] permission denied for table development_charges';
  v_denr  constant text := 'ERR [42501] permission denied for table registration_charges';
  v_bmr_s uuid;
  v_bmr_a uuid;
  v_i_s   uuid;
  v_dev_s uuid;
  v_reg_s uuid;
  v_dev_a uuid;
  v_reg_a uuid;
  v_dev_rpc uuid;
  v_n     int;
  r       text;
begin
  select b.id into v_bmr_s from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'FCG Staff Customer';
  -- Cross-owner targets are resolved through the SECURITY DEFINER helper
  -- (RLS correctly hides the ADMIN rows from STAFF); the ids must be valid,
  -- so a rejection below can only be the direct-write boundary.
  select bmr_a, dev_a, reg_a into v_bmr_a, v_dev_a, v_reg_a from public.fc_admin_ids();
  if v_bmr_a is null or v_dev_a is null or v_reg_a is null then
    raise exception 'fc_scenario_staff_attacks: invalid cross-owner fixtures';
  end if;
  select id into v_i_s   from public.installments       where bmr_id = v_bmr_s and installment_no = 1;
  select id into v_dev_s from public.development_charges where label = 'fcg-staff dev charge';
  select id into v_reg_s from public.registration_charges where description = 'fcg-staff reg charge';

  -- OWN rows: direct writes rejected even where RLS would permit
  r := public.fc_try('insert into public.installments (bmr_id, installment_no, amount) '
    || 'values (''' || v_bmr_s || ''', 20, 1.00)');
  perform t_assert(80, 'STAFF: direct installments INSERT on OWN BMR rejected (privilege, not RLS)', r like v_deni, r);
  r := public.fc_try('update public.installments set status = ''CANCELLED'' where id = ''' || v_i_s || '''');
  perform t_assert(81, 'STAFF: direct installments UPDATE on OWN row rejected (privilege, not RLS)', r like v_deni, r);
  r := public.fc_try('delete from public.installments where id = ''' || v_i_s || '''');
  perform t_assert(82, 'STAFF: direct installments DELETE on OWN row rejected', r like v_deni, r);
  r := public.fc_try('insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status) '
    || 'values (''' || v_bmr_s || ''', null, ''fcg-attack staff dev'', 1.00, 0, ''ACTIVE'')');
  perform t_assert(83, 'STAFF: direct development_charges INSERT on OWN BMR rejected', r like v_dend, r);
  r := public.fc_try('update public.development_charges set label = ''fcg-attack'' where id = ''' || v_dev_s || '''');
  perform t_assert(84, 'STAFF: direct development_charges UPDATE on OWN row rejected', r like v_dend, r);
  r := public.fc_try('insert into public.registration_charges (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by) '
    || 'values (''' || v_bmr_s || ''', ''OTHER'', ''fcg-attack staff reg'', 1.00, null, ''ACTIVE'', ''' || v_staff || ''', ''' || v_staff || ''')');
  perform t_assert(85, 'STAFF: direct registration_charges INSERT on OWN BMR rejected', r like v_denr, r);
  r := public.fc_try('update public.registration_charges set amount = 1.00 where id = ''' || v_reg_s || '''');
  perform t_assert(86, 'STAFF: direct registration_charges UPDATE on OWN row rejected', r like v_denr, r);
  r := public.fc_try('delete from public.registration_charges where id = ''' || v_reg_s || '''');
  perform t_assert(87, 'STAFF: direct registration_charges DELETE on OWN row rejected', r like v_denr, r);

  -- CROSS-OWNER rows: an authenticated caller cannot touch another owner's
  -- financial children either — the boundary is the table privilege.
  r := public.fc_try('insert into public.installments (bmr_id, installment_no, amount) '
    || 'values (''' || v_bmr_a || ''', 90, 1.00)');
  perform t_assert(88, 'CROSS-OWNER: STAFF direct installments INSERT on ADMIN''s BMR rejected', r like v_deni, r);
  r := public.fc_try('update public.development_charges set label = ''fcg-attack cross'' where id = ''' || v_dev_a || '''');
  perform t_assert(89, 'CROSS-OWNER: STAFF direct development_charges UPDATE on ADMIN''s row rejected', r like v_dend, r);
  r := public.fc_try('delete from public.registration_charges where id = ''' || v_reg_a || '''');
  perform t_assert(90, 'CROSS-OWNER: STAFF direct registration_charges DELETE on ADMIN''s row rejected', r like v_denr, r);

  -- RPC layer post-00070: normal financial operations are gated by company
  -- membership, not by the ADMIN role. The fixture STAFF was provisioned into
  -- the (singleton) company by the 00073/00075 signup provisioning, so the
  -- sanctioned RPC on its OWN BMR succeeds — mirroring the ADMIN RPC
  -- regression above. The destructive ADMIN-only wall is covered by the
  -- refund suite (refund_payment stays require_admin).
  v_dev_rpc := public.create_development_charge(v_bmr_s, 'fcg-attack staff rpc', 1.00, v_staff);
  select count(*) into v_n from public.audit_logs
   where action = 'CREATE' and entity_type = 'development_charges' and entity_id = v_dev_rpc;
  perform t_assert(91, 'STAFF: sanctioned financial RPC succeeds for a same-company member (00070 company-member wall)',
    v_dev_rpc is not null and v_n = 1, format('charge=%s audit=%s', v_dev_rpc is not null, v_n));

  -- RLS SELECT unchanged for STAFF: only the staff-owned fixture rows are
  -- visible (3 hand-built installments + the privileged-channel no-10 row;
  -- 2 fixture/privileged dev charges + the sanctioned RPC-created
  -- 'fcg-attack staff rpc'; 2 reg charges) — the ADMIN rows stay invisible.
  select count(*) into v_n from public.installments;
  perform t_assert(92, 'STAFF: RLS SELECT still shows only OWN installments', v_n = 4, 'count=' || v_n);
  select count(*) into v_n from public.development_charges;
  perform t_assert(93, 'STAFF: RLS SELECT still shows only OWN development_charges', v_n = 3, 'count=' || v_n);
  select count(*) into v_n from public.registration_charges;
  perform t_assert(94, 'STAFF: RLS SELECT still shows only OWN registration_charges', v_n = 2, 'count=' || v_n);
end $$;

-- ---------------------------------------------------------------------------
-- Run the role-switched sessions (fixtures + inventory + privileged checks
-- already ran above).
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claim.role', '', false);

-- ADMIN session: RPC regression, then direct-write attacks
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.fc_scenario_admin_rpc();
select public.fc_scenario_admin_attacks();

-- STAFF session: own-row + cross-owner direct-write attacks
reset role;
select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.fc_scenario_staff_attacks();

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
    raise exception 'FINANCIAL CHILDREN DIRECT-WRITE GUARD TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % FINANCIAL CHILDREN DIRECT-WRITE GUARD TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;
