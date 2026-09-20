-- record_activity_scope_test.sql — Batch 4W activity-scope regression (00072).
--
-- Regression suite for the record_activity() record-scope repair (migration
-- 00072). The 00071 function's final filter `l.entity_id in (select entity_id
-- from scope)` resolved the unqualified `entity_id` as a correlated reference
-- to the OUTER `l.entity_id` (the scope CTE's column was actually named
-- `p_entity_id`), so the filter degenerated into a tautology and EVERY
-- company-visible audit row leaked into EVERY record timeline.
--
-- 00072 declares the CTE column explicitly — `scope(entity_id)` — and reads
-- it qualified — `(select s.entity_id from scope s)`. This suite proves:
--   * a customer timeline contains ONLY its own, its BMRs' and its BMRs'
--     children's activity — and NOT an unrelated project row, NOT the other
--     customer's activity, NOT the profile/MFA noise row (all of which the
--     buggy function returned, despite being company-visible);
--   * BMR and payment timelines load and are strictly graph-scoped;
--   * cross-company ids and bogus uuids resolve to EMPTY timelines;
--   * the function contract is unchanged (STABLE, SECURITY INVOKER,
--     authenticated-only EXECUTE, setof audit_logs).
--
-- Expected timelines under the fixed function (fixture map in acts_fixtures.sql):
--   ('customers', custA)   -> 3 rows {custA, bmrA, payA}; projA row excluded
--   ('bmr_accounts', bmrA) -> 2 rows {bmrA, payA}; custA row excluded
--   ('payments', payA)     -> 2 rows {payA, bmrA}
--   ('projects', projA)    -> 1 row {projA}
--   ('customers', custB)   -> 1 row {custB}; profiles noise row excluded
--   ('bmr_accounts', bmrB) -> 1 row {bmrB}; profiles noise row excluded
--   cross-company / bogus  -> 0 rows
--
-- Usage (throwaway container, after the replay applied 00072):
--   psql -v ON_ERROR_STOP=1 -U postgres -d postgres \
--        -f record_activity_scope_test.sql
--   Success marker: RECORD ACTIVITY SCOPE TESTS PASSED
--
-- Companion evidence: tests/batch4w-activity-fix/_before_leak_demo.sql
-- runs the SAME fixtures against the BUGGY 00071 body and prints the leak.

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

-- Production ACL re-application (direct DML is revoked in production; the
-- blanket grant above mirrors Supabase defaults, so re-apply the final ACL).
revoke insert, update, delete on public.payments from authenticated;
revoke insert, update, delete on public.refunds from authenticated;
revoke insert, update, delete on public.refund_allocations from authenticated;
revoke insert, update, delete on public.payment_allocations from authenticated;
revoke insert, update, delete on public.installments from authenticated;
revoke insert, update, delete on public.development_charges from authenticated;
revoke insert, update, delete on public.registration_charges from authenticated;
revoke insert, update, delete, truncate on public.audit_logs from authenticated;
revoke insert, update, delete, truncate on public.v_profile_directory from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.organizations from authenticated;

-- Supabase parity for the auth schema (the auth.uid() shim is parsed under
-- the downgraded role inside plpgsql bodies).
grant usage on schema auth to authenticated;

\ir acts_fixtures.sql

-- ---------------------------------------------------------------------------
-- Scenario runners. Created as postgres (SECURITY INVOKER on purpose) and
-- executed under `set role authenticated` + the auth.uid() GUC shim, so every
-- record_activity() call runs exactly as it would for a real session and RLS
-- applies throughout.
-- ---------------------------------------------------------------------------
create or replace function public.acts_scenario_compa() returns void
language plpgsql security invoker set search_path = public as $$
declare
  v_ca    uuid := public.acts_cust_a();
  v_cb    uuid := public.acts_cust_b();
  v_ba    uuid := public.acts_bmr_a();
  v_bb    uuid := public.acts_bmr_b();
  v_pa    uuid := public.acts_pay_a();
  v_pr    uuid := public.acts_proj_a();
  v_pb    uuid := public.acts_proj_b();
  v_noise uuid := public.acts_compb_uid();
  v_cnt   int;
begin
  -- 1. Customer A timeline: exactly its own + its BMR's + its payment's rows.
  select count(*) into v_cnt from public.record_activity('customers', v_ca);
  perform public.t_assert(1, 'CompA customer timeline returns exactly 3 rows (customer + BMR + payment)',
    v_cnt = 3, 'count=' || v_cnt);

  -- 2. ... and NOTHING else: every row must belong to {custA, bmrA, payA}.
  perform public.t_assert(2, 'CompA customer timeline contains only {custA, bmrA, payA} entity ids',
    not exists (select 1 from public.record_activity('customers', v_ca)
                 where entity_id not in (v_ca, v_ba, v_pa)), '');

  -- 3. THE LEAK CLASS: the unrelated Company A project audit row must be
  --    excluded (the buggy 00071 body returned it on every timeline).
  select count(*) into v_cnt
    from public.record_activity('customers', v_ca)
   where entity_type = 'projects';
  perform public.t_assert(3, 'CompA customer timeline excludes the unrelated project audit row',
    v_cnt = 0, 'project rows=' || v_cnt);

  -- 4. Requirement: Customer A's timeline must not contain Customer B.
  select count(*) into v_cnt
    from public.record_activity('customers', v_ca)
   where entity_id in (v_cb, v_bb, v_pb, v_noise);
  perform public.t_assert(4, 'CompA customer timeline contains no Company B entity (customer/BMR/project/noise)',
    v_cnt = 0, 'company-B rows=' || v_cnt);

  -- 5. Requirement: no unrelated profile/MFA/system events.
  select count(*) into v_cnt
    from public.record_activity('customers', v_ca)
   where entity_type in ('profiles', 'mfa_factors', 'system_events');
  perform public.t_assert(5, 'CompA customer timeline contains no profile/MFA/system events',
    v_cnt = 0, 'noise rows=' || v_cnt);

  -- 6. The payment's events belong to the customer timeline (documented graph).
  perform public.t_assert(6, 'CompA customer timeline includes its BMR payment events',
    exists (select 1 from public.record_activity('customers', v_ca)
             where entity_type = 'payments' and entity_id = v_pa), '');
exception when others then
  perform public.t_assert(0, 'CompA scenario (part 1) aborted', false, sqlerrm);
end $$;

create or replace function public.acts_scenario_compa_part2() returns void
language plpgsql security invoker set search_path = public as $$
declare
  v_ca    uuid := public.acts_cust_a();
  v_cb    uuid := public.acts_cust_b();
  v_ba    uuid := public.acts_bmr_a();
  v_bb    uuid := public.acts_bmr_b();
  v_pa    uuid := public.acts_pay_a();
  v_pr    uuid := public.acts_proj_a();
  v_pb    uuid := public.acts_proj_b();
  v_noise uuid := public.acts_compb_uid();
  v_cnt   int;
begin
  -- 7. BMR timeline still loads: exactly the BMR's own + payment rows.
  select count(*) into v_cnt from public.record_activity('bmr_accounts', v_ba);
  perform public.t_assert(7, 'CompA BMR timeline loads with exactly 2 rows (BMR + payment)',
    v_cnt = 2, 'count=' || v_cnt);

  -- 8. BMR timeline is graph-scoped: no customer row, no Company B rows.
  select count(*) into v_cnt
    from public.record_activity('bmr_accounts', v_ba)
   where entity_type = 'customers'
      or entity_id in (v_ca, v_cb, v_bb, v_pr, v_pb, v_noise);
  perform public.t_assert(8, 'CompA BMR timeline excludes customer rows and foreign entities',
    v_cnt = 0, 'out-of-scope rows=' || v_cnt);

  -- 9. Payment timeline: its own row + its BMR's row (the documented graph).
  select count(*) into v_cnt from public.record_activity('payments', v_pa);
  perform public.t_assert(9, 'CompA payment timeline returns exactly 2 rows (payment + its BMR)',
    v_cnt = 2, 'count=' || v_cnt);
  perform public.t_assert(10, 'CompA payment timeline entity ids = {payA, bmrA}',
    not exists (select 1 from public.record_activity('payments', v_pa)
                 where entity_id not in (v_pa, v_ba)), '');

  -- 11. Positive control: the project's own timeline still loads for its owner.
  select count(*) into v_cnt from public.record_activity('projects', v_pr);
  perform public.t_assert(11, 'CompA project timeline loads (1 row)',
    v_cnt = 1, 'count=' || v_cnt);

  -- 12. Cross-company ids resolve to an EMPTY timeline.
  select (select count(*) from public.record_activity('customers', v_cb))
       + (select count(*) from public.record_activity('bmr_accounts', v_bb))
       + (select count(*) from public.record_activity('projects', v_pb))
    into v_cnt;
  perform public.t_assert(12, 'Cross-company ids resolve to an empty timeline (Company A caller)',
    v_cnt = 0, 'rows=' || v_cnt);

  -- 13. Bogus uuids and unknown entity types resolve to an empty timeline.
  select (select count(*) from public.record_activity('customers', gen_random_uuid()))
       + (select count(*) from public.record_activity('bmr_accounts', gen_random_uuid()))
       + (select count(*) from public.record_activity('payments', gen_random_uuid()))
       + (select count(*) from public.record_activity('nonexistent_type', v_ca))
    into v_cnt;
  perform public.t_assert(13, 'Bogus uuids / unknown entity type resolve to an empty timeline',
    v_cnt = 0, 'rows=' || v_cnt);

  -- 14. Pagination still honours limit/offset.
  select (select count(*) from public.record_activity('customers', v_ca, 2, 0))
       + (select count(*) from public.record_activity('customers', v_ca, 2, 2))
    into v_cnt;
  perform public.t_assert(14, 'Pagination honours limit/offset (2 + 1 rows of 3)',
    v_cnt = 3, 'paged rows=' || v_cnt);
exception when others then
  perform public.t_assert(0, 'CompA scenario (part 2) aborted', false, sqlerrm);
end $$;

create or replace function public.acts_scenario_compb() returns void
language plpgsql security invoker set search_path = public as $$
declare
  v_ca    uuid := public.acts_cust_a();
  v_cb    uuid := public.acts_cust_b();
  v_ba    uuid := public.acts_bmr_a();
  v_bb    uuid := public.acts_bmr_b();
  v_pa    uuid := public.acts_pay_a();
  v_noise uuid := public.acts_compb_uid();
  v_cnt   int;
begin
  -- 15. VISIBILITY CONTROL: the Company B member can directly read all four
  --     of its company's audit rows (so the exclusions below are proven to be
  --     record-scope behaviour, not RLS hiding the rows).
  select count(*) into v_cnt from public.audit_logs;
  perform public.t_assert(15, 'Company B member directly sees its 4 audit rows (visibility control)',
    exists (select 1 from public.audit_logs where entity_id = v_cb)
    and exists (select 1 from public.audit_logs where entity_id = v_bb)
    and exists (select 1 from public.audit_logs where entity_id = v_noise)
    and exists (select 1 from public.audit_logs where entity_type = 'projects'),
    'direct count=' || v_cnt);

  -- 16. Customer B timeline: its own + its BMR's rows (the documented graph);
  --     no profile/MFA noise row.
  select count(*) into v_cnt from public.record_activity('customers', v_cb);
  perform public.t_assert(16, 'CompB customer timeline returns exactly 2 rows (customer + its BMR)',
    v_cnt = 2, 'count=' || v_cnt);
  select count(*) into v_cnt
    from public.record_activity('customers', v_cb)
   where entity_type not in ('customers', 'bmr_accounts')
      or entity_id in (v_ca, v_ba, v_pa, v_noise);
  perform public.t_assert(17, 'CompB customer timeline excludes the company-visible MFA noise row and all Company A entities',
    v_cnt = 0, 'leaked rows=' || v_cnt);

  -- 18. BMR B timeline: its own row only; the noise row is company-visible but
  --     NOT part of the record's scope.
  select count(*) into v_cnt from public.record_activity('bmr_accounts', v_bb);
  perform public.t_assert(18, 'CompB BMR timeline returns exactly 1 row (its own)',
    v_cnt = 1, 'count=' || v_cnt);
  select count(*) into v_cnt
    from public.record_activity('bmr_accounts', v_bb)
   where entity_id <> v_bb
      or entity_type = 'profiles';
  perform public.t_assert(19, 'CompB BMR timeline excludes the company-visible MFA noise row',
    v_cnt = 0, 'leaked rows=' || v_cnt);

  -- 20. Cross-company ids resolve to an EMPTY timeline (Company B caller).
  select (select count(*) from public.record_activity('customers', v_ca))
       + (select count(*) from public.record_activity('bmr_accounts', v_ba))
       + (select count(*) from public.record_activity('payments', v_pa))
    into v_cnt;
  perform public.t_assert(20, 'Cross-company ids resolve to an empty timeline (Company B caller)',
    v_cnt = 0, 'rows=' || v_cnt);
exception when others then
  perform public.t_assert(0, 'CompB scenario aborted', false, sqlerrm);
end $$;

-- ---------------------------------------------------------------------------
-- Run: Company A STAFF, then Company B ADMIN — every call as a real session.
-- ---------------------------------------------------------------------------
select public.acts_set_session(public.acts_compa_uid());
set role authenticated;
select public.acts_scenario_compa();
select public.acts_scenario_compa_part2();
reset role;

select public.acts_set_session(public.acts_compb_uid());
set role authenticated;
select public.acts_scenario_compb();
reset role;
select public.acts_set_session(null);

-- ---------------------------------------------------------------------------
-- Function contract (unchanged by 00072): STABLE, SECURITY INVOKER, setof
-- audit_logs, executable by authenticated only.
-- ---------------------------------------------------------------------------
do $$
declare
  v_cnt int;
begin
  select count(*) into v_cnt from pg_proc
   where proname = 'record_activity'
     and provolatile = 's' and prosecdef = false and proretset;
  perform public.t_assert(21, 'record_activity contract: single STABLE SECURITY INVOKER setof overload',
    v_cnt = 1, 'matching overloads=' || v_cnt);

  perform public.t_assert(22, 'record_activity executable by authenticated, NOT by anon',
    has_function_privilege('authenticated', 'public.record_activity(text,uuid,int,int)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.record_activity(text,uuid,int,int)', 'EXECUTE'), '');

  perform public.t_assert(23, 'audit_logs boundary intact: 1 SELECT policy, no direct write for authenticated',
    (select count(*) from pg_policies where schemaname = 'public' and tablename = 'audit_logs') = 1
    and not has_table_privilege('authenticated', 'public.audit_logs', 'INSERT')
    and not has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.audit_logs', 'DELETE'), '');
end $$;

-- ---------------------------------------------------------------------------
-- Summary. The success marker is what the replay greps for.
-- ---------------------------------------------------------------------------
do $$
declare
  r       record;
  v_total int;
  v_fail  int;
begin
  select count(*), count(*) filter (where not passed) into v_total, v_fail from test_results;
  if v_fail = 0 and v_total > 0 then
    raise notice 'RECORD ACTIVITY SCOPE TESTS: %/% checks passed', v_total, v_total;
    raise notice 'RECORD ACTIVITY SCOPE TESTS PASSED';
  else
    raise notice 'RECORD ACTIVITY SCOPE TESTS FAILED (% of % failed)', v_fail, v_total;
    for r in select test_no, name, detail from test_results where not passed order by id loop
      raise notice '  FAIL #%- %  [%]', coalesce(r.test_no, 0), r.name, r.detail;
    end loop;
  end if;
end $$;

rollback;
