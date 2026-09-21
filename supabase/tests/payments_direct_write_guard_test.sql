-- payments_direct_write_guard_test.sql — PHASE 2B-2: direct `payments` writes
-- must be impossible for `authenticated`.
--
-- Migration 00044 revokes INSERT/UPDATE/DELETE on public.payments from the
-- `authenticated` role (SELECT stays granted). All legitimate payment writes
-- flow through the SECURITY DEFINER financial RPCs, which execute with the
-- table owner's privileges and are unaffected by the revoke.
--
-- Coverage (all disposable; ONE transaction that ROLLS BACK):
--   ACL inventory        : authenticated keeps SELECT, loses INSERT/UPDATE/
--                          DELETE; postgres/owner keeps everything; all seven
--                          payment RPCs stay SECURITY DEFINER + search_path =
--                          public + EXECUTE-to-authenticated; the 00011
--                          payments guards and the 00043 profiles guard still
--                          exist; RLS stays enabled (and NOT forced) on
--                          payments; the payments_*_own policies are intact.
--   Privileged channel   : postgres/SQL-editor/service-role style direct
--                          writes still work; physical DELETE is still blocked
--                          by the existing trigger for EVERY role.
--   ADMIN RPC regression : record_payment, edit_payment, refund_payment,
--                          cancel_refund, bounce_cheque, cancel_payment and
--                          early_settlement all still succeed when executed by
--                          an authenticated ADMIN session (`set role
--                          authenticated` + admin JWT, exactly like PostgREST).
--   Direct-write attacks : authenticated ADMIN INSERT (fabricated payment) and
--                          UPDATE of amount / status / bmr_id / method /
--                          payment_date / notes / recorded_by, plus DELETE, are
--                          ALL rejected. Verified against an ACTIVE BMR, a
--                          COMPLETED BMR (settlement payment) and a payment
--                          carrying an ACTIVE refund (the Phase 2A state).
--                          Row and counts are verified unchanged afterwards.
--   STAFF                : direct INSERT/UPDATE rejected even on rows the
--                          STAFF owns (privilege denial, not RLS); profile
--                          self-escalation still rejected by the 00043 guard;
--                          the 00070/4T normal-operation RPC still refuses a
--                          forged actor id (no ADMIN-only wall remains for
--                          record_payment); RLS SELECT still scoped.
--   Phase 7 (00048)      : the payments INSERT/UPDATE/DELETE RLS write
--                          policies are DROPPED — direct writes are closed at
--                          the policy layer too, so the boundary no longer
--                          depends on the 00044 grant revoke alone.
--
-- Denial-mechanism proof (STEP 11): every direct-write rejection asserts the
-- exact SQLSTATE + text "permission denied for table payments" AND
-- has_table_privilege('authenticated', ...) — which distinguishes the SQL
-- privilege boundary from RLS ("new row violates row-level security policy")
-- and from trigger errors ("DELETE is not allowed on ...").
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f payments_direct_write_guard_test.sql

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
-- must exercise the post-00044 payments ACL exactly as production has it.
grant usage on schema public to anon, authenticated;

-- SECURITY INVOKER on purpose: p_sql executes as the CURRENT (downgraded)
-- role, so privilege checks / RLS / triggers apply exactly as they would for a
-- PostgREST request. Returns 'ok:<rows>' or 'ERR [<sqlstate>] <message>'.
create or replace function public.pw_try(p_sql text)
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
--    * STAFF actor 55555555-…-5555 with an OWNED BMR plus a direct
--      (privileged-channel) payment — proves STAFF is blocked even on rows
--      RLS would let them touch.
--    * ADMIN fixtures: BMR_A (stays ACTIVE; exercised via all seven RPCs) and
--      BMR_B (settled to COMPLETED by early_settlement inside the RPC
--      scenario).
-- ---------------------------------------------------------------------------
create or replace function public.pw_setup_fixtures() returns void
language plpgsql as $$
declare
  v_staff uuid := '55555555-5555-5555-5555-555555555555';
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
    ('00000000-0000-0000-0000-000000000000', v_staff, 'pwg-staff@rems-dev.test', 'not-used-in-harness', now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"PWG Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  -- 00026 auto-created the profile ADMIN; force it to STAFF through the
  -- privileged (owner) channel — exactly what the 00043 guard permits.
  update public.profiles set role = 'STAFF', phone = '01555555555' where id = v_staff;
  -- Batch 4X (00073): signup no longer auto-attaches a new account to the
  -- deployment company. This fixture models a STAFF MEMBER of that company,
  -- so its membership is provisioned through the same privileged channel â€”
  -- the documented operator path, exactly as seed.sql provisions the dev staff.
  update public.profiles
     set company_id = (select id from public.organizations order by created_at limit 1)
   where id = v_staff and company_id is null;
  if not exists (select 1 from public.profiles p
                  where p.id = v_staff and p.role = 'STAFF' and p.is_active) then
    raise exception 'pw_setup_fixtures: failed to build STAFF fixture';
  end if;

  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'PWG Staff Customer', '01555555556', 'ACTIVE', v_staff) returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'PWG Staff Project', 'Fake (disposable)', 'ACTIVE', v_staff) returning id into v_proj;
  -- create_bmr is ADMIN-only (require_admin), and bmr_accounts.owner_id is
  -- immutable (00021), so the disposable STAFF-owned BMR is inserted directly
  -- through the privileged channel (superuser == SQL editor / service_role
  -- shape) with owner_id = STAFF. Minimal state: no schedule/plots needed for
  -- the payments-boundary proofs below.
  insert into public.bmr_accounts (project_id, customer_id, installment_count, installment_amount, status, owner_id)
  values (v_proj, v_cust, 50, 2800.00, 'ACTIVE', v_staff)
  returning id into v_bmr;
  -- Privileged-channel INSERT (SQL editor / service role / migrations shape):
  -- the 00044 revoke targets `authenticated` only.
  insert into public.payments (bmr_id, amount, payment_date, method, status, recorded_by, notes)
  values (v_bmr, 2800.00, current_date, 'CASH', 'ACTIVE', v_staff, 'pwg-staff: direct fixture payment');

  -- ADMIN fixtures -----------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'PWG Admin Customer', '01555555557', 'ACTIVE', v_admin) returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'PWG Admin Project', 'Fake (disposable)', 'ACTIVE', v_admin) returning id into v_proj;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'PWG-A1', 5, 500000, 'AVAILABLE', v_admin) returning id into v_prop;
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);           -- BMR_A (stays ACTIVE)
  perform public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'PWG-B1', 5, 500000, 'AVAILABLE', v_admin) returning id into v_prop;
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);           -- BMR_B (settled later)
  perform public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);
end $$;

-- ---------------------------------------------------------------------------
-- Run fixtures now (superuser, before any role switch), then the inventory and
-- privileged-channel checks, then the scenario definitions and sessions.
-- ---------------------------------------------------------------------------
reset role;
select public.pw_setup_fixtures();

-- ---------------------------------------------------------------------------
-- 1. ACL / trigger / RPC inventory (superuser). Documents the boundary and
--    proves nothing else moved.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 1. ACL / trigger / RPC inventory (superuser). Documents the boundary and
--    proves nothing else moved.
-- ---------------------------------------------------------------------------
do $$
declare
  v_count int;
begin
  perform t_assert(1, 'ACL: authenticated keeps SELECT on payments',
    has_table_privilege('authenticated', 'public.payments', 'SELECT'),
    has_table_privilege('authenticated', 'public.payments', 'SELECT')::text);
  perform t_assert(2, 'ACL: authenticated has NO INSERT on payments',
    not has_table_privilege('authenticated', 'public.payments', 'INSERT'), '');
  perform t_assert(3, 'ACL: authenticated has NO UPDATE on payments',
    not has_table_privilege('authenticated', 'public.payments', 'UPDATE'), '');
  perform t_assert(4, 'ACL: authenticated has NO DELETE on payments',
    not has_table_privilege('authenticated', 'public.payments', 'DELETE'), '');
  perform t_assert(5, 'ACL: table owner (postgres) keeps INSERT/UPDATE/DELETE on payments',
    has_table_privilege('postgres', 'public.payments', 'INSERT')
    and has_table_privilege('postgres', 'public.payments', 'UPDATE')
    and has_table_privilege('postgres', 'public.payments', 'DELETE'), '');
  if to_regrole('service_role') is not null then
    perform t_assert(6, 'ACL: service_role keeps INSERT/UPDATE/DELETE on payments',
      has_table_privilege('service_role', 'public.payments', 'INSERT')
      and has_table_privilege('service_role', 'public.payments', 'UPDATE')
      and has_table_privilege('service_role', 'public.payments', 'DELETE'), '');
  else
    perform t_assert(6, 'ACL: service_role keeps INSERT/UPDATE/DELETE on payments',
      true, 'service_role role absent in this environment (harness); n/a');
  end if;

  select count(*) into v_count from pg_catalog.pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('record_payment', 'edit_payment', 'cancel_payment',
                       'bounce_cheque', 'refund_payment', 'cancel_refund',
                       'early_settlement')
     and p.prosecdef
     and p.proconfig::text like '%search_path=public%';
  perform t_assert(7, 'RPC: all 7 payment RPCs remain SECURITY DEFINER with search_path=public',
    v_count = 7, 'count=' || v_count);

  select count(*) into v_count
    from pg_catalog.pg_proc p,
         lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('record_payment', 'edit_payment', 'cancel_payment',
                       'bounce_cheque', 'refund_payment', 'cancel_refund',
                       'early_settlement')
     and a.grantee = (select oid from pg_catalog.pg_roles where rolname = 'authenticated')
     and a.privilege_type = 'EXECUTE';
  perform t_assert(8, 'RPC: EXECUTE on all 7 payment RPCs still granted to authenticated',
    v_count = 7, 'count=' || v_count);

  perform t_assert(9, 'Triggers: trg_payments_guard (BEFORE UPDATE) still on payments',
    exists (select 1 from pg_catalog.pg_trigger
             where tgrelid = 'public.payments'::regclass
               and tgname = 'trg_payments_guard' and not tgisinternal), '');
  perform t_assert(10, 'Triggers: trg_payments_no_delete (BEFORE DELETE) still on payments',
    exists (select 1 from pg_catalog.pg_trigger
             where tgrelid = 'public.payments'::regclass
               and tgname = 'trg_payments_no_delete' and not tgisinternal), '');
  perform t_assert(11, 'Phase 2B-1: trg_profiles_role_is_active_guard still on profiles',
    exists (select 1 from pg_catalog.pg_trigger
             where tgrelid = 'public.profiles'::regclass
               and tgname = 'trg_profiles_role_is_active_guard' and not tgisinternal), '');

  perform t_assert(12, 'RLS: enabled and NOT FORCE on payments (owner / SECURITY DEFINER path intact)',
    (select relrowsecurity and not relforcerowsecurity
       from pg_catalog.pg_class where oid = 'public.payments'::regclass), '');
  perform t_assert(13, 'RLS: payments write policies dropped (00048 — direct writes closed at policy layer)',
    (select count(*) from pg_catalog.pg_policies
      where schemaname = 'public' and tablename = 'payments'
        and policyname in ('payments_insert_own', 'payments_update_own', 'payments_delete_own')) = 0, '');
  perform t_assert(14, 'RLS: payments_select_own policy unchanged',
    exists (select 1 from pg_catalog.pg_policies
             where schemaname = 'public' and tablename = 'payments'
               and policyname = 'payments_select_own'), '');
end $$;

-- ---------------------------------------------------------------------------
-- 2. Privileged channel (superuser == SQL editor / service_role equivalent):
--    direct writes keep working; physical DELETE stays trigger-blocked for
--    every role (defense-in-depth preserved).
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 2. Privileged channel (superuser == SQL editor / service_role equivalent):
--    direct writes keep working; physical DELETE stays trigger-blocked for
--    every role (defense-in-depth preserved).
-- ---------------------------------------------------------------------------
do $$
declare
  v_rows int;
begin
  insert into public.payments (bmr_id, amount, payment_date, method, status, recorded_by, notes)
  select b.id, 1234.56, current_date, 'CASH', 'ACTIVE', '00000000-0000-0000-0000-000000000001', 'pwg-priv: disposable'
    from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'PWG Admin Customer'
   limit 1;
  get diagnostics v_rows = row_count;
  perform t_assert(20, 'PRIVILEGED: direct INSERT as owner/superuser still works', v_rows = 1, '');

  update public.payments set notes = 'pwg-priv: disposable (updated)' where notes = 'pwg-priv: disposable';
  get diagnostics v_rows = row_count;
  perform t_assert(21, 'PRIVILEGED: direct UPDATE as owner/superuser still works', v_rows = 1, '');

  begin
    delete from public.payments where notes like 'pwg-priv:%';
    perform t_assert(22, 'PRIVILEGED: physical DELETE still blocked by trigger (defense-in-depth)', false, 'delete succeeded');
  exception when others then
    perform t_assert(22, 'PRIVILEGED: physical DELETE still blocked by trigger (defense-in-depth)',
      sqlerrm like 'DELETE is not allowed on payments%', sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 3. ADMIN RPC regression (runs as `set role authenticated` + admin JWT —
--    exactly the PostgREST channel). All seven financial mutations must keep
--    working with the direct-write privileges revoked.
-- ---------------------------------------------------------------------------
create or replace function public.pw_scenario_admin_rpc() returns void
language plpgsql as $$
declare
  v_admin  uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr_a  uuid;
  v_bmr_b  uuid;
  v_pay1   uuid;
  v_pay2   uuid;
  v_pay3   uuid;
  v_i1 uuid; v_i2 uuid; v_i3 uuid; v_i4 uuid; v_i5 uuid;
  v_alloc  uuid;
  v_alloc2 uuid;
  v_refund  uuid;
  v_refund2 uuid;
  v_rem    numeric(14, 2);
  v_settle uuid;
  v_n      int;
  v_amt    numeric(14, 2);
  v_paid   numeric(14, 2);
  v_st     text;
  v_rb     uuid;
  v_lstat  text;
  v_astat  text;
  v_pstat  text;
  v_bflag  boolean;
begin
  select bp.bmr_id into v_bmr_a from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'PWG-A1';
  select bp.bmr_id into v_bmr_b from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'PWG-B1';
  select id into v_i1 from public.installments where bmr_id = v_bmr_a and installment_no = 1;
  select id into v_i2 from public.installments where bmr_id = v_bmr_a and installment_no = 2;
  select id into v_i3 from public.installments where bmr_id = v_bmr_a and installment_no = 3;
  select id into v_i4 from public.installments where bmr_id = v_bmr_a and installment_no = 4;
  select id into v_i5 from public.installments where bmr_id = v_bmr_a and installment_no = 5;

  -- (1) record_payment -------------------------------------------------------
  v_pay1 := public.record_payment(v_bmr_a, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i1, 'amount', 2800.00, 'bmr_property_id', null)),
    v_admin, p_notes => 'pwg-rpc: payment 1');
  select amount, status, recorded_by into v_amt, v_st, v_rb from public.payments where id = v_pay1;
  select paid_amount into v_paid from public.installments where id = v_i1;
  perform t_assert(30, 'RPC: record_payment still records + allocates (auth.uid() bound)',
    v_pay1 is not null and v_amt = 2800.00 and v_st = 'ACTIVE' and v_rb = v_admin and v_paid = 2800.00,
    format('pay=%s amount=%s status=%s recorded_by_ok=%s i1=%s', v_pay1 is not null, v_amt, v_st, v_rb = v_admin, v_paid));

  -- (2) edit_payment ---------------------------------------------------------
  perform public.edit_payment(v_pay1, 5600.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i2, 'amount', 2800.00, 'bmr_property_id', null),
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i3, 'amount', 2800.00, 'bmr_property_id', null)),
    v_admin, p_new_notes => 'pwg-rpc: payment 1 after edit');
  select amount into v_amt from public.payments where id = v_pay1;
  select paid_amount into v_paid from public.installments where id = v_i1;
  perform t_assert(31, 'RPC: edit_payment still re-plans allocations (old target released)',
    v_amt = 5600.00 and v_paid = 0.00, format('amount=%s i1=%s', v_amt, v_paid));
  select paid_amount into v_paid from public.installments where id = v_i2;
  perform t_assert(32, 'RPC: edit_payment funded the new plan targets',
    v_paid = 2800.00, format('i2=%s', v_paid));

  -- (3) refund_payment -------------------------------------------------------
  select a.id into v_alloc from public.payment_allocations a
   where a.payment_id = v_pay1 and a.installment_id = v_i2 and a.status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr_a, v_pay1, 2800.00, current_date, 'CASH',
    'pwg-rpc: refund of the i2 line', v_admin, array[v_alloc], v_admin);
  select status into v_st from public.refunds where id = v_refund;
  select status into v_lstat from public.refund_allocations where refund_id = v_refund;
  select paid_amount into v_paid from public.installments where id = v_i2;
  perform t_assert(33, 'RPC: refund_payment still reverses the covered allocation',
    v_refund is not null and v_st = 'ACTIVE' and v_lstat = 'ACTIVE' and v_paid = 0.00,
    format('refund=%s status=%s line=%s i2=%s', v_refund is not null, v_st, v_lstat, v_paid));

  -- (4) cancel_refund --------------------------------------------------------
  perform public.cancel_refund(v_refund, 'pwg-rpc: refund cancelled', v_admin);
  select status into v_st from public.refunds where id = v_refund;
  select status into v_lstat from public.refund_allocations where refund_id = v_refund;
  select status into v_astat from public.payment_allocations where id = v_alloc;
  select paid_amount into v_paid from public.installments where id = v_i2;
  perform t_assert(34, 'RPC: cancel_refund still restores the allocation + caches',
    v_st = 'CANCELLED' and v_lstat = 'REVERSED' and v_astat = 'ACTIVE' and v_paid = 2800.00,
    format('refund=%s line=%s alloc=%s i2=%s', v_st, v_lstat, v_astat, v_paid));

  -- (5) leave an ACTIVE refund on the i3 line (Phase 2A attack surface) ------
  select a.id into v_alloc2 from public.payment_allocations a
   where a.payment_id = v_pay1 and a.installment_id = v_i3 and a.status = 'ACTIVE';
  v_refund2 := public.refund_payment(v_bmr_a, v_pay1, 2800.00, current_date, 'CASH',
    'pwg-rpc: open refund', v_admin, array[v_alloc2], v_admin);
  select status into v_st from public.refunds where id = v_refund2;
  perform t_assert(35, 'RPC: open ACTIVE refund exists for the direct-write states',
    v_refund2 is not null and v_st = 'ACTIVE', format('refund2=%s status=%s', v_refund2 is not null, v_st));

  -- (6) bounce_cheque --------------------------------------------------------
  v_pay2 := public.record_payment(v_bmr_a, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i4, 'amount', 2800.00, 'bmr_property_id', null)),
    v_admin, p_cheque_number => 'PWG-CHQ-0001', p_bank_name => 'PWG Bank',
    p_notes => 'pwg-rpc: cheque to bounce');
  perform public.bounce_cheque(v_pay2, 'pwg-rpc: cheque bounced', v_admin);
  select status, (bounced_at is not null) into v_st, v_bflag from public.payments where id = v_pay2;
  select paid_amount into v_paid from public.installments where id = v_i4;
  perform t_assert(36, 'RPC: bounce_cheque still bounces + reverses',
    v_st = 'BOUNCED' and v_bflag and v_paid = 0.00,
    format('status=%s bounced_at=%s i4=%s', v_st, v_bflag, v_paid));

  -- (7) cancel_payment -------------------------------------------------------
  v_pay3 := public.record_payment(v_bmr_a, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i5, 'amount', 2800.00, 'bmr_property_id', null)),
    v_admin, p_notes => 'pwg-rpc: cash to cancel');
  perform public.cancel_payment(v_pay3, 'pwg-rpc: cancelled', v_admin);
  select status into v_st from public.payments where id = v_pay3;
  select count(*) into v_n from public.payment_allocations
   where payment_id = v_pay3 and status = 'REVERSED';
  select paid_amount into v_paid from public.installments where id = v_i5;
  perform t_assert(37, 'RPC: cancel_payment still reverses everything it touched',
    v_st = 'CANCELLED' and v_n = 1 and v_paid = 0.00,
    format('status=%s reversed_allocs=%s i5=%s', v_st, v_n, v_paid));

  -- (8) early_settlement -----------------------------------------------------
  select remaining into v_rem from public.v_bmr_ledger where bmr_id = v_bmr_b;
  v_settle := public.early_settlement(v_bmr_b, v_rem, current_date, 'CASH', v_admin, 'pwg-rpc: settlement');
  select status into v_st from public.bmr_accounts where id = v_bmr_b;
  select count(*) into v_n from public.bmr_properties where bmr_id = v_bmr_b and status = 'COMPLETED';
  select remaining into v_paid from public.v_bmr_ledger where bmr_id = v_bmr_b;
  perform t_assert(38, 'RPC: early_settlement still completes the BMR exactly',
    v_settle is not null and v_st = 'COMPLETED' and v_n = 1 and v_paid = 0.00,
    format('settle=%s bmr=%s completed_props=%s remaining=%s', v_settle is not null, v_st, v_n, v_paid));
  select status into v_st from public.properties
   where id = (select property_id from public.bmr_properties where bmr_id = v_bmr_b);
  select status, amount into v_pstat, v_amt from public.payments where id = v_settle;
  perform t_assert(39, 'RPC: settlement payment ACTIVE, plots SOLD',
    v_st = 'SOLD' and v_pstat = 'ACTIVE' and v_amt = v_rem,
    format('plot=%s pay=%s amount=%s (remaining=%s)', v_st, v_pstat, v_amt, v_rem));

  -- (9) SELECT retained for authenticated (RLS read path unchanged) ----------
  select count(*) into v_n from public.payments
   where bmr_id = v_bmr_a and notes like 'pwg-rpc:%';
  perform t_assert(40, 'SELECT: authenticated ADMIN still reads own payments (3 on BMR_A)',
    v_n = 3, 'count=' || v_n);
end $$;



-- ---------------------------------------------------------------------------
-- 4. ADMIN direct-write attacks (same authenticated-ADMIN channel that could
--    exploit the vulnerability before 00044). Every attempt must die with
--    SQLSTATE 42501 "permission denied for table payments" — the SQL privilege
--    layer, NOT an RLS policy and NOT a trigger.
-- ---------------------------------------------------------------------------
create or replace function public.pw_scenario_admin_attacks() returns void
language plpgsql as $$
declare
  v_admin  uuid := '00000000-0000-0000-0000-000000000001';
  v_staff  uuid := '55555555-5555-5555-5555-555555555555';
  v_denied constant text := 'ERR [42501] permission denied for table%';
  v_bmr_a  uuid;
  v_bmr_b  uuid;
  v_pay1   uuid;
  v_settle uuid;
  v_snap   jsonb;
  v_after  jsonb;
  v_n      int;
  v_n2     int;
  r        text;
begin
  select bp.bmr_id into v_bmr_a from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'PWG-A1';
  select bp.bmr_id into v_bmr_b from public.bmr_properties bp
    join public.properties pr on pr.id = bp.property_id where pr.plot_number = 'PWG-B1';
  select id into v_pay1 from public.payments where notes = 'pwg-rpc: payment 1 after edit';
  select id into v_settle from public.payments where notes = 'pwg-rpc: settlement';
  select to_jsonb(p) into v_snap from public.payments p where id = v_pay1;
  select count(*) into v_n from public.payments where bmr_id = v_bmr_a;

  -- STEP 6 A: fabricated INSERT on an ACTIVE BMR
  r := public.pw_try('insert into public.payments (bmr_id, amount, payment_date, method, status, recorded_by, notes) '
    || 'values (''' || v_bmr_a || ''', 99999.00, current_date, ''CASH'', ''ACTIVE'', ''' || v_admin || ''', ''pwg: fabricated'')');
  perform t_assert(50, 'ATTACK A: ADMIN direct INSERT (fabricated payment) rejected', r like v_denied, r);

  -- STEP 6 B..H: every financially meaningful column
  r := public.pw_try('update public.payments set amount = 1.00 where id = ''' || v_pay1 || '''');
  perform t_assert(51, 'ATTACK B: ADMIN direct UPDATE amount rejected', r like v_denied, r);
  r := public.pw_try('update public.payments set status = ''CANCELLED'' where id = ''' || v_pay1 || '''');
  perform t_assert(52, 'ATTACK C: ADMIN direct UPDATE status rejected', r like v_denied, r);
  r := public.pw_try('update public.payments set bmr_id = ''' || v_bmr_b || ''' where id = ''' || v_pay1 || '''');
  perform t_assert(53, 'ATTACK D: ADMIN direct UPDATE bmr_id rejected', r like v_denied, r);
  r := public.pw_try('update public.payments set method = ''CHEQUE'' where id = ''' || v_pay1 || '''');
  perform t_assert(54, 'ATTACK E: ADMIN direct UPDATE method rejected', r like v_denied, r);
  r := public.pw_try('update public.payments set payment_date = current_date - 100 where id = ''' || v_pay1 || '''');
  perform t_assert(55, 'ATTACK F: ADMIN direct UPDATE payment_date rejected', r like v_denied, r);
  r := public.pw_try('update public.payments set notes = ''pwg: tampered'' where id = ''' || v_pay1 || '''');
  perform t_assert(56, 'ATTACK G: ADMIN direct UPDATE notes rejected', r like v_denied, r);
  r := public.pw_try('update public.payments set recorded_by = ''' || v_staff || ''' where id = ''' || v_pay1 || '''');
  perform t_assert(57, 'ATTACK H: ADMIN direct UPDATE recorded_by rejected', r like v_denied, r);

  -- STEP 6 I: physical DELETE (privilege denial fires before the trigger)
  r := public.pw_try('delete from public.payments where id = ''' || v_pay1 || '''');
  perform t_assert(58, 'ATTACK I: ADMIN direct DELETE rejected (privilege layer)', r like v_denied, r);

  -- nothing changed
  select to_jsonb(p) into v_after from public.payments p where id = v_pay1;
  perform t_assert(59, 'ATTACKS: payment row identical after every rejected attempt', v_after = v_snap, '');
  select count(*) into v_n2 from public.payments where bmr_id = v_bmr_a;
  perform t_assert(60, 'ATTACKS: no fabricated payment landed; payment count unchanged', v_n2 = v_n, format('%s vs %s', v_n, v_n2));

  -- STEP 7: COMPLETED BMR (settled payment)
  r := public.pw_try('update public.payments set amount = 100.00 where id = ''' || v_settle || '''');
  perform t_assert(61, 'COMPLETED BMR: direct amount UPDATE on settlement payment rejected', r like v_denied, r);
  r := public.pw_try('update public.payments set status = ''CANCELLED'' where id = ''' || v_settle || '''');
  perform t_assert(62, 'COMPLETED BMR: direct status UPDATE on settlement payment rejected', r like v_denied, r);

  -- STEP 7: payment carrying an ACTIVE refund (the Phase 2A state)
  perform t_assert(63, 'STATE: payment 1 carries an ACTIVE refund',
    exists (select 1 from public.refunds where payment_id = v_pay1 and status = 'ACTIVE'), '');
  r := public.pw_try('update public.payments set status = ''CANCELLED'' where id = ''' || v_pay1 || '''');
  perform t_assert(64, 'ACTIVE REFUND: direct status UPDATE rejected', r like v_denied, r);
  r := public.pw_try('update public.payments set amount = 42.00 where id = ''' || v_pay1 || '''');
  perform t_assert(65, 'ACTIVE REFUND: direct amount UPDATE rejected', r like v_denied, r);

  -- STEP 11: the denial mechanism is the SQL privilege layer
  perform t_assert(66, 'MECHANISM: authenticated lacks INSERT/UPDATE/DELETE, keeps SELECT (SQLSTATE 42501 boundary)',
    (not has_table_privilege('authenticated', 'public.payments', 'INSERT'))
    and (not has_table_privilege('authenticated', 'public.payments', 'UPDATE'))
    and (not has_table_privilege('authenticated', 'public.payments', 'DELETE'))
    and has_table_privilege('authenticated', 'public.payments', 'SELECT'), '');
end $$;

-- ---------------------------------------------------------------------------
-- 5. STAFF attacks (authenticated STAFF session). The 00044 boundary is
--    role-blind: STAFF is blocked even on rows RLS would let them touch, and
--    the Phase 2B-1 self-escalation guard must remain intact.
-- ---------------------------------------------------------------------------
create or replace function public.pw_scenario_staff_attacks() returns void
language plpgsql as $$
declare
  v_staff  uuid := '55555555-5555-5555-5555-555555555555';
  v_denied constant text := 'ERR [42501] permission denied for table%';
  v_bmr_s  uuid;
  v_pay_s  uuid;
  v_n      int;
  r        text;
begin
  select b.id into v_bmr_s from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'PWG Staff Customer';
  select id into v_pay_s from public.payments where notes = 'pwg-staff: direct fixture payment';

  r := public.pw_try('insert into public.payments (bmr_id, amount, payment_date, method, status, recorded_by, notes) '
    || 'values (''' || v_bmr_s || ''', 777.00, current_date, ''CASH'', ''ACTIVE'', ''' || v_staff || ''', ''pwg: staff fabricated'')');
  perform t_assert(70, 'STAFF: direct INSERT on own BMR rejected', r like v_denied, r);
  r := public.pw_try('update public.payments set amount = 1.00 where id = ''' || v_pay_s || '''');
  perform t_assert(71, 'STAFF: direct UPDATE on OWN payment rejected (privilege, not RLS)', r like v_denied, r);
  r := public.pw_try('delete from public.payments where id = ''' || v_pay_s || '''');
  perform t_assert(72, 'STAFF: direct DELETE rejected', r like v_denied, r);

  -- Phase 2B-1 interaction: self-escalation must still be impossible.
  r := public.pw_try('update public.profiles set role = ''ADMIN'' where id = ''' || v_staff || '''');
  perform t_assert(73, 'STAFF: self-escalation still rejected (00043 guard intact)',
    r like 'ERR %only an active ADMIN may change role or is_active%', r);

  -- 00070/4T RPC contract: record_payment is a NORMAL company operation now
  -- (the old ADMIN-only wall is gone), so the authorization invariant that
  -- survives at this boundary is require_company_member()'s actor binding —
  -- the actor must BE the authenticated session. A STAFF session that tries to
  -- write a payment AS someone else (here: forging the ADMIN's uuid) is
  -- refused, and nothing is written.
  begin
    perform public.record_payment(v_bmr_s, 100.00, current_date, 'CASH', jsonb_build_array(),
      '00000000-0000-0000-0000-000000000001'::uuid);
    perform t_assert(74, 'STAFF: financial RPC refuses a forged actor id (00070 actor binding intact)',
      false, 'call succeeded');
  exception when others then
    select count(*) into v_n from public.payments where bmr_id = v_bmr_s and amount = 100.00;
    perform t_assert(74, 'STAFF: financial RPC refuses a forged actor id (00070 actor binding intact)',
      sqlerrm like 'actor % does not match the authenticated session%' and v_n = 0,
      sqlerrm || ' | fabricated_payments=' || v_n);
  end;

  -- RLS SELECT unchanged for STAFF.
  select count(*) into v_n from public.payments where bmr_id = v_bmr_s;
  perform t_assert(75, 'STAFF: RLS SELECT still shows own payments', v_n = 1, 'count=' || v_n);
  select count(*) into v_n from public.payments where notes like 'pwg-rpc:%';
  perform t_assert(76, 'STAFF: RLS SELECT still hides other users'' payments', v_n = 0, 'count=' || v_n);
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
select public.pw_scenario_admin_rpc();
select public.pw_scenario_admin_attacks();

-- STAFF session: direct-write attacks + 2B-1 guard
reset role;
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.pw_scenario_staff_attacks();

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
    raise exception 'PAYMENT DIRECT-WRITE GUARD TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % PAYMENT DIRECT-WRITE GUARD TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;





