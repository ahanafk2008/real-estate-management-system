-- refund_direct_write_guard_test.sql — PHASE 4A: direct `refunds` /
-- `refund_allocations` writes must be impossible for `authenticated`.
--
-- Migration 00046 revokes INSERT/UPDATE/DELETE on public.refunds and
-- public.refund_allocations from the `authenticated` role (SELECT stays
-- granted). All legitimate refund writes flow through the SECURITY DEFINER
-- RPCs refund_payment / cancel_refund, which execute with the table owner's
-- privileges and are unaffected by the revoke.
--
-- Coverage (all disposable; ONE transaction that ROLLS BACK):
--   ACL inventory         : authenticated keeps SELECT, loses INSERT/UPDATE/
--                           DELETE on both tables; postgres/owner keeps
--                           everything; RLS stays enabled (and NOT forced);
--                           the post-00070 policy inventory remains
--                           (refunds: select/insert/update own +
--                           refunds_delete_admin; refund_allocations:
--                           SELECT-only);
--                           the refund integrity / guard / no-delete triggers
--                           remain; refund_payment + cancel_refund stay
--                           SECURITY DEFINER with search_path = public and
--                           EXECUTE for authenticated.
--   ADMIN RPC regression  : refund_payment creates the refund + allocation
--                           lines, reverses the payment allocations, keeps
--                           caches / ledger synchronized and writes audit;
--                           cancel_refund restores everything and writes
--                           audit (both called from an authenticated ADMIN
--                           session, exactly like PostgREST).
--   Settlement interaction: refund_payment on a COMPLETED BMR is still
--                           rejected by the Phase 2A status guard; a stale
--                           refund created BEFORE settlement can still be
--                           cancelled after the BMR is COMPLETED.
--   Direct-write attacks  : authenticated ADMIN INSERT (fabricated refund /
--                           allocation lines), UPDATE of amount / status /
--                           bmr_id / payment_id / reason / approved_by
--                           (refund) and amount / refund_id /
--                           payment_allocation_id / status (allocation
--                           lines), plus DELETE, are ALL rejected — against
--                           an ACTIVE BMR AND against a COMPLETED BMR's
--                           settlement payment. Rows and counts are verified
--                           unchanged afterwards.
--   STAFF                 : direct INSERT/UPDATE rejected even on rows the
--                           STAFF owns (privilege denial, not RLS); refund
--                           RPCs still ADMIN-only; RLS SELECT still scoped.
--
-- Denial-mechanism proof: every direct-write rejection asserts the exact
-- SQLSTATE + text "permission denied for table refunds / refund_allocations"
-- AND has_table_privilege('authenticated', ...) — which distinguishes the
-- SQL privilege boundary from RLS ("new row violates row-level security
-- policy") and from trigger errors ("refunds: bmr, payment and amount are
-- immutable").
--
-- Run AFTER schema + seed against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f refund_direct_write_guard_test.sql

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
-- must exercise the post-00046 refunds / refund_allocations ACL exactly as
-- production has it.
grant usage on schema public to anon, authenticated;

-- SECURITY INVOKER on purpose: p_sql executes as the CURRENT (downgraded)
-- role, so privilege checks / RLS / triggers apply exactly as they would for a
-- PostgREST request. Returns 'ok:<rows>' or 'ERR [<sqlstate>] <message>'.
create or replace function public.rdw_try(p_sql text)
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
--    * STAFF actor 66666666-…-6666 with an OWNED BMR plus a direct
--      (privileged-channel) payment — proves STAFF is blocked even on rows
--      RLS would let them touch.
--    * ADMIN fixtures: BMR_A (stays ACTIVE; refund lifecycle + attacks) and
--      BMR_B (stale refund, then settled to COMPLETED by early_settlement
--      inside the RPC scenario).
-- ---------------------------------------------------------------------------
create or replace function public.rdw_setup_fixtures() returns void
language plpgsql as $$
declare
  v_staff uuid := '66666666-6666-6666-6666-666666666666';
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
    ('00000000-0000-0000-0000-000000000000', v_staff, 'rdw-staff@rems-dev.test', 'not-used-in-harness', now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"RDW Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  -- 00026 auto-created the profile ADMIN; force it to STAFF through the
  -- privileged (owner) channel — exactly what the 00043 guard permits.
  update public.profiles set role = 'STAFF', phone = '01666666666' where id = v_staff;
  if not exists (select 1 from public.profiles p
                  where p.id = v_staff and p.role = 'STAFF' and p.is_active) then
    raise exception 'rdw_setup_fixtures: failed to build STAFF fixture';
  end if;

  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'RDW Staff Customer', '01666666667', 'ACTIVE', v_staff) returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'RDW Staff Project', 'Fake (disposable)', 'ACTIVE', v_staff) returning id into v_proj;
  -- create_bmr is ADMIN-only (require_admin), and bmr_accounts.owner_id is
  -- immutable (00021), so the disposable STAFF-owned BMR is inserted directly
  -- through the privileged channel (superuser == SQL editor / service_role
  -- shape) with owner_id = STAFF. Minimal state: no schedule/plots needed.
  insert into public.bmr_accounts (project_id, customer_id, installment_count, installment_amount, status, owner_id)
  values (v_proj, v_cust, 50, 2800.00, 'ACTIVE', v_staff)
  returning id into v_bmr;
  -- Privileged-channel INSERT (SQL editor / service role / migrations shape):
  -- the 00046 revoke targets `authenticated` only.
  insert into public.payments (bmr_id, amount, payment_date, method, status, recorded_by, notes)
  values (v_bmr, 2800.00, current_date, 'CASH', 'ACTIVE', v_staff, 'rdw-staff: direct fixture payment');

  -- ADMIN fixtures -----------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'RDW Admin Customer', '01666666668', 'ACTIVE', v_admin) returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'RDW Admin Project', 'Fake (disposable)', 'ACTIVE', v_admin) returning id into v_proj;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'RDW-A1', 5, 500000, 'AVAILABLE', v_admin) returning id into v_prop;
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);           -- BMR_A (stays ACTIVE)
  perform public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'RDW-B1', 5, 500000, 'AVAILABLE', v_admin) returning id into v_prop;
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);           -- BMR_B (settled later)
  perform public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);
end $$;

-- SECURITY DEFINER helper: simulates the historical stale-refund state on a
-- settled BMR (privileged-channel shape, identical to completed_bmr_guard_test
-- step 10). NOT a legitimate application path — it exists only so the
-- cancel_refund repair path can be exercised as it exists on real data.
create or replace function public.rdw_seed_stale_refund(p_bmr uuid, p_pay uuid, p_alloc uuid, p_admin uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_refund uuid;
begin
  insert into public.refunds
    (bmr_id, payment_id, amount, refund_date, method, reason, status, approved_by, recorded_by)
  values
    (p_bmr, p_pay, 2800.00, current_date, 'CASH', 'rdw: stale refund (historical state)', 'ACTIVE', p_admin, p_admin)
  returning id into v_refund;
  insert into public.refund_allocations (refund_id, payment_allocation_id, amount, status)
  values (v_refund, p_alloc, 2800.00, 'ACTIVE');
  return v_refund;
end $$;

-- SECURITY DEFINER lookups so the STAFF scenario (whose RLS view hides other
-- users' rows) can still target a real refund / allocation row for its
-- direct-write attempts.
create or replace function public.rdw_lookup_open_refund()
returns uuid language sql security definer set search_path = public as $$
  select id from public.refunds where status = 'ACTIVE' order by created_at limit 1
$$;

create or replace function public.rdw_lookup_active_alloc()
returns uuid language sql security definer set search_path = public as $$
  select id from public.payment_allocations where status = 'ACTIVE' order by created_at limit 1
$$;

-- ---------------------------------------------------------------------------
-- Run fixtures now (superuser, before any role switch).
-- ---------------------------------------------------------------------------
reset role;
select public.rdw_setup_fixtures();

-- ---------------------------------------------------------------------------
-- 1. ACL / trigger / RPC inventory (superuser). Documents the boundary and
--    proves nothing else moved.
-- ---------------------------------------------------------------------------
do $$
declare
  v_count int;
begin
  -- ACL -------------------------------------------------------------------
  perform t_assert(1, 'ACL: authenticated keeps SELECT on refunds',
    has_table_privilege('authenticated', 'public.refunds', 'SELECT'), '');
  perform t_assert(2, 'ACL: authenticated keeps SELECT on refund_allocations',
    has_table_privilege('authenticated', 'public.refund_allocations', 'SELECT'), '');
  perform t_assert(3, 'ACL: authenticated lost INSERT/UPDATE/DELETE on refunds',
    (not has_table_privilege('authenticated', 'public.refunds', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.refunds', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.refunds', 'DELETE')), '');
  perform t_assert(4, 'ACL: authenticated lost INSERT/UPDATE/DELETE on refund_allocations',
    (not has_table_privilege('authenticated', 'public.refund_allocations', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.refund_allocations', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.refund_allocations', 'DELETE')), '');
  perform t_assert(5, 'ACL: postgres/owner keeps full DML on refunds + refund_allocations',
    has_table_privilege('postgres', 'public.refunds', 'INSERT')
    and has_table_privilege('postgres', 'public.refunds', 'UPDATE')
    and has_table_privilege('postgres', 'public.refunds', 'DELETE')
    and has_table_privilege('postgres', 'public.refund_allocations', 'INSERT')
    and has_table_privilege('postgres', 'public.refund_allocations', 'UPDATE')
    and has_table_privilege('postgres', 'public.refund_allocations', 'DELETE'), '');

  -- RLS flags + policies ----------------------------------------------------
  perform t_assert(6, 'RLS: enabled and NOT forced on refunds + refund_allocations (owner path intact)',
    (select relrowsecurity and not relforcerowsecurity from pg_class where oid = 'public.refunds'::regclass)
    and (select relrowsecurity and not relforcerowsecurity from pg_class where oid = 'public.refund_allocations'::regclass), '');
  -- Post-00070 inventory: `refunds_delete_own` was replaced by the ADMIN-only
  -- `refunds_delete_admin` (destructive delete is an ADMIN operation); the
  -- select/insert/update own policies remain. Exact set + command are pinned.
  select count(*) into v_count from pg_policies
   where schemaname = 'public' and tablename = 'refunds';
  perform t_assert(7, 'RLS: post-00070 refunds inventory — select/insert/update own + refunds_delete_admin (refunds_delete_own removed)',
    v_count = 4
    and (select array_agg(policyname::text order by policyname) from pg_policies
          where schemaname = 'public' and tablename = 'refunds')
        = array['refunds_delete_admin', 'refunds_insert_own', 'refunds_select_own', 'refunds_update_own']
    and (select cmd from pg_policies
          where schemaname = 'public' and tablename = 'refunds'
           and policyname = 'refunds_delete_admin') = 'DELETE'
    and not exists (select 1 from pg_policies
          where schemaname = 'public' and tablename = 'refunds'
           and policyname = 'refunds_delete_own'),
    'count=' || v_count);
  -- Post-00070 inventory: the direct refund_allocations INSERT/UPDATE/DELETE
  -- policies were removed — allocation ledger rows are written exclusively
  -- through the definer RPCs (refund_payment / cancel_refund) — leaving a
  -- SELECT-only policy structure.
  select count(*) into v_count from pg_policies
   where schemaname = 'public' and tablename = 'refund_allocations';
  perform t_assert(8, 'RLS: post-00070 refund_allocations inventory — SELECT-only (direct allocation DML policies removed)',
    v_count = 1
    and (select array_agg(policyname::text order by policyname) from pg_policies
          where schemaname = 'public' and tablename = 'refund_allocations')
        = array['refund_allocations_select_own']
    and (select cmd from pg_policies
          where schemaname = 'public' and tablename = 'refund_allocations'
           and policyname = 'refund_allocations_select_own') = 'SELECT'
    and not exists (select 1 from pg_policies
          where schemaname = 'public' and tablename = 'refund_allocations'
           and policyname in ('refund_allocations_insert_own', 'refund_allocations_update_own',
                              'refund_allocations_delete_own')),
    'count=' || v_count);

  -- Triggers (defense-in-depth + integrity) ----------------------------------
  select count(*) into v_count from pg_trigger
   where tgrelid = 'public.refunds'::regclass and not tgisinternal
     and tgname in ('trg_refunds_no_delete', 'trg_refunds_consistency', 'trg_refunds_guard', 'trg_refunds_updated_at');
  perform t_assert(9, 'TRIGGERS: refunds no-delete / consistency / guard / updated_at intact', v_count = 4, 'count=' || v_count);
  select count(*) into v_count from pg_trigger
   where tgrelid = 'public.refund_allocations'::regclass and not tgisinternal
     and tgname in ('trg_refund_allocations_no_delete', 'trg_refund_allocations_consistency',
                    'trg_refund_allocations_guard', 'trg_refund_allocation_amount',
                    'trg_refund_reverses_alloc', 'trg_refund_alloc_sum', 'trg_refund_allocations_updated_at');
  perform t_assert(10, 'TRIGGERS: refund_allocations no-delete / consistency / guard / sum / reversal intact', v_count = 7, 'count=' || v_count);

  -- RPC hygiene ---------------------------------------------------------------
  perform t_assert(11, 'RPC: refund_payment SECURITY DEFINER, owner postgres, search_path=public',
    (select prosecdef and pg_get_userbyid(proowner) = 'postgres'
       and proconfig::text like '%search_path=public%'
       from pg_proc where pronamespace = 'public'::regnamespace and proname = 'refund_payment'), '');
  perform t_assert(12, 'RPC: cancel_refund SECURITY DEFINER, owner postgres, search_path=public',
    (select prosecdef and pg_get_userbyid(proowner) = 'postgres'
       and proconfig::text like '%search_path=public%'
       from pg_proc where pronamespace = 'public'::regnamespace and proname = 'cancel_refund'), '');
  perform t_assert(13, 'RPC: EXECUTE on refund_payment + cancel_refund still granted to authenticated',
    has_function_privilege('authenticated', 'public.refund_payment(uuid,uuid,numeric,date,public.payment_method,text,uuid,uuid[],uuid,text,date,text,text,text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.cancel_refund(uuid,text,uuid)', 'EXECUTE'), '');
end $$;

-- ---------------------------------------------------------------------------
-- 2. ADMIN RPC regression (authenticated ADMIN session — exactly like
--    PostgREST). Proves the revocation does NOT break the SECURITY DEFINER
--    refund path.
-- ---------------------------------------------------------------------------
create or replace function public.rdw_scenario_admin_rpc() returns void
language plpgsql as $$
declare
  v_admin  uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr_a  uuid;
  v_bmr_b  uuid;
  v_pay1   uuid;
  v_pay_b  uuid;
  v_i1     uuid;
  v_i2     uuid;
  v_i3     uuid;
  v_alloc  uuid;
  v_alloc2 uuid;
  v_alloc_b uuid;
  v_refund uuid;
  v_refund3 uuid;
  v_refund_b uuid;
  v_st     text;
  v_lstat  text;
  v_astat  text;
  v_paid   numeric(14, 2);
  v_rem    numeric(14, 2);
  v_settle uuid;
  v_n      int;
begin
  select bp.bmr_id into v_bmr_a from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'RDW-A1';
  select bp.bmr_id into v_bmr_b from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'RDW-B1';
  perform t_assert(20, 'FIXTURE: BMR_A is ACTIVE', (select status = 'ACTIVE' from public.bmr_accounts where id = v_bmr_a), '');

  select id into v_i1 from public.installments where bmr_id = v_bmr_a and installment_no = 1;
  select id into v_i2 from public.installments where bmr_id = v_bmr_a and installment_no = 2;
  select id into v_i3 from public.installments where bmr_id = v_bmr_a and installment_no = 3;

  -- (1) payment 1 covering installments 1 + 2 -------------------------------
  v_pay1 := public.record_payment(v_bmr_a, 5600.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i1, 'amount', 2800.00, 'bmr_property_id', null),
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i2, 'amount', 2800.00, 'bmr_property_id', null)),
    v_admin, p_notes => 'rdw-rpc: payment 1');
  select remaining into v_rem from public.v_bmr_ledger where bmr_id = v_bmr_a;

  -- (2) refund_payment -------------------------------------------------------
  select a.id into v_alloc from public.payment_allocations a
   where a.payment_id = v_pay1 and a.installment_id = v_i2 and a.status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr_a, v_pay1, 2800.00, current_date, 'CASH',
    'rdw-rpc: refund of the i2 line', v_admin, array[v_alloc], v_admin);
  select status into v_st from public.refunds where id = v_refund;
  select status, count(*) into v_lstat, v_n from public.refund_allocations where refund_id = v_refund group by status;
  select status into v_astat from public.payment_allocations where id = v_alloc;
  select paid_amount into v_paid from public.installments where id = v_i2;
  perform t_assert(21, 'RPC: refund_payment still creates refund + line and reverses the allocation',
    v_refund is not null and v_st = 'ACTIVE' and v_lstat = 'ACTIVE' and v_n = 1
      and v_astat = 'REVERSED' and v_paid = 0.00,
    format('refund=%s status=%s line=%s alloc=%s i2=%s', v_refund is not null, v_st, v_lstat, v_astat, v_paid));
  select remaining into v_paid from public.v_bmr_ledger where bmr_id = v_bmr_a;
  perform t_assert(22, 'RPC: refund_payment keeps the ledger synchronized',
    v_paid = v_rem + 2800.00, format('before=%s after=%s', v_rem, v_paid));
  perform t_assert(23, 'RPC: refund_payment writes the REFUND audit row',
    exists (select 1 from public.audit_logs where action = 'REFUND' and entity_type = 'refunds' and entity_id = v_refund), '');

  -- (3) cancel_refund ----------------------------------------------------------
  perform public.cancel_refund(v_refund, 'rdw-rpc: refund cancelled', v_admin);
  select status, cancelled_by into v_st, v_astat from public.refunds where id = v_refund;
  select status into v_lstat from public.refund_allocations where refund_id = v_refund;
  select paid_amount into v_paid from public.installments where id = v_i2;
  perform t_assert(24, 'RPC: cancel_refund still cancels refund + reverses the line + restores the cache',
    v_st = 'CANCELLED' and v_astat = v_admin::text and v_lstat = 'REVERSED' and v_paid = 2800.00,
    format('refund=%s cancelled_by_ok=%s line=%s i2=%s', v_st, v_astat = v_admin::text, v_lstat, v_paid));
  select status into v_astat from public.payment_allocations where id = v_alloc;
  perform t_assert(25, 'RPC: cancel_refund restores the payment allocation',
    v_astat = 'ACTIVE', '');
  select remaining into v_paid from public.v_bmr_ledger where bmr_id = v_bmr_a;
  perform t_assert(26, 'RPC: cancel_refund restores the ledger', v_paid = v_rem, format('restored=%s expected=%s', v_paid, v_rem));
  perform t_assert(27, 'RPC: cancel_refund writes CANCEL + REVERSE audit rows',
    exists (select 1 from public.audit_logs where action = 'CANCEL' and entity_type = 'refunds' and entity_id = v_refund)
    and exists (select 1 from public.audit_logs where action = 'REVERSE' and entity_type = 'refund_allocations'
                  and entity_id = (select id from public.refund_allocations where refund_id = v_refund)), '');

  -- (4) open ACTIVE refund on the i3 line (direct-write attack target) ---------
  v_pay1 := public.record_payment(v_bmr_a, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i3, 'amount', 2800.00, 'bmr_property_id', null)),
    v_admin, p_notes => 'rdw-rpc: payment on i3');
  select a.id into v_alloc2 from public.payment_allocations a
   where a.payment_id = v_pay1 and a.installment_id = v_i3 and a.status = 'ACTIVE';
  v_refund3 := public.refund_payment(v_bmr_a, v_pay1, 2800.00, current_date, 'CASH',
    'rdw-rpc: open refund on i3', v_admin, array[v_alloc2], v_admin);
  perform t_assert(28, 'RPC: open ACTIVE refund exists as the direct-write target',
    v_refund3 is not null and (select status = 'ACTIVE' from public.refunds where id = v_refund3), '');

  -- (5) settle BMR_B to COMPLETED ------------------------------------------------
  select remaining into v_rem from public.v_bmr_ledger where bmr_id = v_bmr_b;
  v_settle := public.early_settlement(v_bmr_b, v_rem, current_date, 'CASH', v_admin, 'rdw-rpc: settlement');
  perform t_assert(30, 'SETTLEMENT: BMR_B is COMPLETED, settlement payment ACTIVE',
    (select status = 'COMPLETED' from public.bmr_accounts where id = v_bmr_b)
    and v_settle is not null
    and (select status = 'ACTIVE' from public.payments where id = v_settle), '');

  -- (6) refund_payment after COMPLETED: rejected by the Phase 2A status guard ----
  begin
    perform public.refund_payment(v_bmr_b, v_settle, 1.00, current_date, 'CASH',
      'rdw: refund after COMPLETED', v_admin, array[]::uuid[], v_admin);
    perform t_assert(31, 'SETTLEMENT: refund_payment rejected after COMPLETED (Phase 2A guard unchanged)',
      false, 'call succeeded');
  exception when others then
    perform t_assert(31, 'SETTLEMENT: refund_payment rejected after COMPLETED (Phase 2A guard unchanged)',
      sqlerrm like 'refund_payment: BMR % is not ACTIVE (%)', sqlerrm);
  end;

  -- (7) stale refund on the COMPLETED BMR: cancel_refund still allowed and works --
  -- The stale state is seeded through the privileged channel (historical shape,
  -- same as completed_bmr_guard_test step 10); the repair path itself must be
  -- unchanged.
  select a.id into v_alloc_b from public.payment_allocations a
    join public.installments i on i.id = a.installment_id
   where a.payment_id = v_settle and i.installment_no = 1 and a.status = 'ACTIVE';
  v_refund_b := public.rdw_seed_stale_refund(v_bmr_b, v_settle, v_alloc_b, v_admin);
  select remaining into v_paid from public.v_bmr_ledger where bmr_id = v_bmr_b;
  perform t_assert(32, 'SETTLEMENT: stale refund seeded ACTIVE against the settlement payment',
    v_refund_b is not null
    and (select status = 'ACTIVE' from public.refunds where id = v_refund_b)
    and v_paid = 2800.00, format('refund=%s remaining=%s', v_refund_b is not null, v_paid));
  perform public.cancel_refund(v_refund_b, 'rdw-rpc: stale refund cancelled after settlement', v_admin);
  select status into v_st from public.refunds where id = v_refund_b;
  select status into v_lstat from public.refund_allocations where refund_id = v_refund_b;
  select status into v_astat from public.payment_allocations where id = v_alloc_b;
  select paid_amount into v_paid from public.installments where id = v_i1;
  select remaining into v_rem from public.v_bmr_ledger where bmr_id = v_bmr_b;
  perform t_assert(33, 'SETTLEMENT: stale-refund cancellation still works after COMPLETED',
    v_st = 'CANCELLED' and v_lstat = 'REVERSED' and v_astat = 'ACTIVE' and v_paid = 2800.00 and v_rem = 0.00,
    format('refund=%s line=%s alloc=%s i1=%s ledger=%s', v_st, v_lstat, v_astat, v_paid, v_rem));

  -- (8) SELECT retained for authenticated (RLS read path unchanged) ----------------
  select count(*) into v_n from public.refunds where bmr_id in (v_bmr_a, v_bmr_b);
  perform t_assert(34, 'SELECT: authenticated ADMIN still reads own refunds', v_n = 3, 'count=' || v_n);
  select count(*) into v_n from public.refund_allocations ra
    join public.refunds r on r.id = ra.refund_id
   where r.bmr_id in (v_bmr_a, v_bmr_b);
  perform t_assert(35, 'SELECT: authenticated ADMIN still reads own refund_allocations', v_n = 3, 'count=' || v_n);

end $$;

-- ---------------------------------------------------------------------------
-- 3. ADMIN direct-write attacks (the authenticated-ADMIN channel that could
--    exploit the vulnerability before 00046). Every attempt must die with
--    SQLSTATE 42501 "permission denied for table refunds / refund_allocations"
--    — the SQL privilege layer, NOT an RLS policy and NOT a trigger.
-- ---------------------------------------------------------------------------
create or replace function public.rdw_scenario_admin_attacks() returns void
language plpgsql as $$
declare
  v_admin     uuid := '00000000-0000-0000-0000-000000000001';
  v_denied_r  constant text := 'ERR [42501] permission denied for table refunds';
  v_denied_ra constant text := 'ERR [42501] permission denied for table refund_allocations';
  v_bmr_a     uuid;
  v_bmr_b     uuid;
  v_pay1      uuid;
  v_settle    uuid;
  v_refund    uuid;
  v_alloc_i1  uuid;
  v_alloc_s   uuid;
  v_snap_r    jsonb;
  v_snap_ra   jsonb;
  v_n         int;
  v_n2        int;
  r           text;
begin
  select bp.bmr_id into v_bmr_a from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'RDW-A1';
  select bp.bmr_id into v_bmr_b from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'RDW-B1';
  select id into v_pay1 from public.payments where notes = 'rdw-rpc: payment 1';
  select id into v_settle from public.payments where notes = 'rdw-rpc: settlement';
  select id into v_refund from public.refunds where bmr_id = v_bmr_a and status = 'ACTIVE';
  select a.id into v_alloc_i1 from public.payment_allocations a
    join public.installments i on i.id = a.installment_id
   where a.payment_id = v_pay1 and i.installment_no = 1 and a.status = 'ACTIVE';

  select to_jsonb(x) into v_snap_r from public.refunds x where id = v_refund;
  select to_jsonb(x) into v_snap_ra from public.refund_allocations x where refund_id = v_refund;
  select count(*) into v_n from public.refunds where bmr_id = v_bmr_a;
  select count(*) into v_n2 from public.refund_allocations ra
    join public.refunds r on r.id = ra.refund_id where r.bmr_id = v_bmr_a;

  -- refunds ------------------------------------------------------------------
  r := public.rdw_try('insert into public.refunds (bmr_id, payment_id, amount, refund_date, method, reason, approved_by, recorded_by) '
    || 'values (''' || v_bmr_a || ''', ''' || v_pay1 || ''', 1.00, current_date, ''CASH'', ''rdw: fabricated refund'', '''
    || v_admin || ''', ''' || v_admin || ''')');
  perform t_assert(40, 'ATTACK A: ADMIN direct INSERT (fabricated refund) rejected', r like v_denied_r, r);
  r := public.rdw_try('update public.refunds set amount = 999.00 where id = ''' || v_refund || '''');
  perform t_assert(41, 'ATTACK B: ADMIN direct UPDATE amount rejected', r like v_denied_r, r);
  r := public.rdw_try('update public.refunds set status = ''CANCELLED'' where id = ''' || v_refund || '''');
  perform t_assert(42, 'ATTACK C: ADMIN direct UPDATE status rejected', r like v_denied_r, r);
  r := public.rdw_try('update public.refunds set bmr_id = ''' || v_bmr_b || ''' where id = ''' || v_refund || '''');
  perform t_assert(43, 'ATTACK D: ADMIN direct UPDATE bmr_id rejected', r like v_denied_r, r);
  r := public.rdw_try('update public.refunds set payment_id = ''' || v_settle || ''' where id = ''' || v_refund || '''');
  perform t_assert(44, 'ATTACK E: ADMIN direct UPDATE payment_id rejected', r like v_denied_r, r);
  r := public.rdw_try('update public.refunds set reason = ''rdw: rewritten'' where id = ''' || v_refund || '''');
  perform t_assert(45, 'ATTACK F: ADMIN direct UPDATE reason rejected', r like v_denied_r, r);
  r := public.rdw_try('update public.refunds set approved_by = ''' || v_admin || ''' where id = ''' || v_refund || '''');
  perform t_assert(46, 'ATTACK G: ADMIN direct UPDATE approved_by rejected', r like v_denied_r, r);
  r := public.rdw_try('delete from public.refunds where id = ''' || v_refund || '''');
  perform t_assert(47, 'ATTACK H: ADMIN direct DELETE rejected (privilege layer)', r like v_denied_r, r);

  -- refund_allocations ---------------------------------------------------------
  r := public.rdw_try('insert into public.refund_allocations (refund_id, payment_allocation_id, amount) '
    || 'values (''' || v_refund || ''', ''' || v_alloc_i1 || ''', 2800.00)');
  perform t_assert(48, 'ATTACK I: ADMIN direct INSERT (fabricated refund line) rejected', r like v_denied_ra, r);
  r := public.rdw_try('update public.refund_allocations set amount = 1.00 where refund_id = ''' || v_refund || '''');
  perform t_assert(49, 'ATTACK J: ADMIN direct UPDATE amount rejected', r like v_denied_ra, r);
  r := public.rdw_try('update public.refund_allocations set refund_id = ''' || v_refund || ''' where refund_id = ''' || v_refund || '''');
  perform t_assert(50, 'ATTACK K: ADMIN direct UPDATE refund_id rejected', r like v_denied_ra, r);
  r := public.rdw_try('update public.refund_allocations set payment_allocation_id = ''' || v_alloc_i1 || ''' where refund_id = ''' || v_refund || '''');
  perform t_assert(51, 'ATTACK L: ADMIN direct UPDATE payment_allocation_id rejected', r like v_denied_ra, r);
  r := public.rdw_try('update public.refund_allocations set status = ''REVERSED'' where refund_id = ''' || v_refund || '''');
  perform t_assert(52, 'ATTACK M: ADMIN direct UPDATE status rejected', r like v_denied_ra, r);
  r := public.rdw_try('delete from public.refund_allocations where refund_id = ''' || v_refund || '''');
  perform t_assert(53, 'ATTACK N: ADMIN direct DELETE rejected (privilege layer)', r like v_denied_ra, r);

  -- nothing changed -------------------------------------------------------------
  perform t_assert(54, 'ATTACKS: refund row identical after every rejected attempt',
    (select to_jsonb(x) = v_snap_r from public.refunds x where id = v_refund), '');
  perform t_assert(55, 'ATTACKS: refund allocation rows identical after every rejected attempt',
    (select to_jsonb(x) = v_snap_ra from public.refund_allocations x where refund_id = v_refund), '');
  perform t_assert(56, 'ATTACKS: no fabricated refund landed; refund count unchanged',
    (select count(*) from public.refunds where bmr_id = v_bmr_a) = v_n, format('%s rows', v_n));
  perform t_assert(57, 'ATTACKS: no fabricated refund line landed; line count unchanged',
    (select count(*) from public.refund_allocations ra
       join public.refunds r on r.id = ra.refund_id where r.bmr_id = v_bmr_a) = v_n2, format('%s lines', v_n2));

  -- COMPLETED BMR (settlement payment): the Phase 2A bypass cannot be recreated
  -- through direct table writes either.
  select a.id into v_alloc_s from public.payment_allocations a
   where a.payment_id = v_settle and a.status = 'ACTIVE'
   order by a.created_at, a.id limit 1;
  r := public.rdw_try('insert into public.refunds (bmr_id, payment_id, amount, refund_date, method, reason, approved_by, recorded_by) '
    || 'values (''' || v_bmr_b || ''', ''' || v_settle || ''', 1.00, current_date, ''CASH'', ''rdw: refund on settled BMR'', '''
    || v_admin || ''', ''' || v_admin || ''')');
  perform t_assert(58, 'COMPLETED BMR: direct refund INSERT on settlement payment rejected', r like v_denied_r, r);
  r := public.rdw_try('insert into public.refund_allocations (refund_id, payment_allocation_id, amount) '
    || 'values (''' || v_refund || ''', ''' || v_alloc_s || ''', 1.00)');
  perform t_assert(59, 'COMPLETED BMR: direct refund_allocation INSERT on settlement allocation rejected', r like v_denied_ra, r);

  -- denial mechanism is the SQL privilege layer
  perform t_assert(60, 'MECHANISM: authenticated lacks INSERT/UPDATE/DELETE, keeps SELECT on both tables (SQLSTATE 42501 boundary)',
    (not has_table_privilege('authenticated', 'public.refunds', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.refunds', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.refunds', 'DELETE'))
    and has_table_privilege('authenticated', 'public.refunds', 'SELECT')
    and (not has_table_privilege('authenticated', 'public.refund_allocations', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.refund_allocations', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.refund_allocations', 'DELETE'))
    and has_table_privilege('authenticated', 'public.refund_allocations', 'SELECT'), '');
end $$;

-- ---------------------------------------------------------------------------
-- 4. STAFF attacks (authenticated STAFF session). The 00046 boundary is
--    role-blind: STAFF is blocked even on rows RLS would let them touch, and
--    the refund RPCs remain ADMIN-only.
-- ---------------------------------------------------------------------------
create or replace function public.rdw_scenario_staff_attacks() returns void
language plpgsql as $$
declare
  v_staff    uuid := '66666666-6666-6666-6666-666666666666';
  v_denied_r  constant text := 'ERR [42501] permission denied for table refunds';
  v_denied_ra constant text := 'ERR [42501] permission denied for table refund_allocations';
  v_bmr_s    uuid;
  v_pay_s    uuid;
  v_refund   uuid;
  v_alloc_i1 uuid;
  r          text;
  v_n        int;
begin
  select b.id into v_bmr_s from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'RDW Staff Customer';
  select id into v_pay_s from public.payments where notes = 'rdw-staff: direct fixture payment';
  v_refund := public.rdw_lookup_open_refund();
  v_alloc_i1 := public.rdw_lookup_active_alloc();

  -- STAFF owns this BMR (RLS would let them touch its rows) — the denial must
  -- therefore come from the SQL privilege layer, NOT from RLS.
  r := public.rdw_try('insert into public.refunds (bmr_id, payment_id, amount, refund_date, method, reason, approved_by, recorded_by) '
    || 'values (''' || v_bmr_s || ''', ''' || v_pay_s || ''', 1.00, current_date, ''CASH'', ''rdw: staff fabricated'', '''
    || v_staff || ''', ''' || v_staff || ''')');
  perform t_assert(70, 'STAFF: direct refund INSERT on OWN BMR rejected (privilege, not RLS)', r like v_denied_r, r);
  r := public.rdw_try('update public.refunds set amount = 1.00 where id = ''' || v_refund || '''');
  perform t_assert(71, 'STAFF: direct refund UPDATE rejected', r like v_denied_r, r);
  r := public.rdw_try('insert into public.refund_allocations (refund_id, payment_allocation_id, amount) '
    || 'values (''' || v_refund || ''', ''' || v_alloc_i1 || ''', 1.00)');
  perform t_assert(72, 'STAFF: direct refund_allocation INSERT rejected', r like v_denied_ra, r);
  r := public.rdw_try('update public.refund_allocations set amount = 1.00 where refund_id = ''' || v_refund || '''');
  perform t_assert(73, 'STAFF: direct refund_allocation UPDATE rejected', r like v_denied_ra, r);
  r := public.rdw_try('delete from public.refunds where id = ''' || v_refund || '''');
  perform t_assert(74, 'STAFF: direct refund DELETE rejected', r like v_denied_r, r);

  -- RPC layer unchanged: STAFF still cannot execute refund mutations.
  begin
    perform public.refund_payment(v_bmr_s, v_pay_s, 1.00, current_date, 'CASH',
      'rdw: staff refund', v_staff, array[]::uuid[], v_staff);
    perform t_assert(75, 'STAFF: refund_payment still ADMIN-only (unchanged)', false, 'call succeeded');
  exception when others then
    perform t_assert(75, 'STAFF: refund_payment still ADMIN-only (unchanged)',
      sqlerrm like 'actor % does not have ADMIN role%', sqlerrm);
  end;

  -- RLS SELECT unchanged for STAFF: no refund rows are visible to them.
  select count(*) into v_n from public.refunds;
  perform t_assert(76, 'STAFF: RLS SELECT still hides other users'' refunds', v_n = 0, 'count=' || v_n);
end $$;

-- ---------------------------------------------------------------------------
-- Run the role-switched sessions (fixtures + inventory already ran above).
-- ---------------------------------------------------------------------------

-- ADMIN session: RPC regression + settlement interaction, then direct-write attacks
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.rdw_scenario_admin_rpc();
select public.rdw_scenario_admin_attacks();

-- STAFF session: direct-write attacks
reset role;
select set_config('request.jwt.claim.sub', '66666666-6666-6666-6666-666666666666', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.rdw_scenario_staff_attacks();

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
    raise exception 'REFUND DIRECT-WRITE GUARD TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % REFUND DIRECT-WRITE GUARD TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;



