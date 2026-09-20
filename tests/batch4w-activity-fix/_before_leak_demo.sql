-- _before_leak_demo.sql — BEFORE-fix evidence for the Batch 4W scope report.
--
-- Runs the SHARED Batch 4W fixtures (acts_fixtures.sql) against the BUGGY
-- record_activity body shipped in 00071 and prints what the timelines looked
-- like before migration 00072. Run this BEFORE applying 00072 (the replay
-- does exactly that). Pure evidence: prints probes, asserts nothing.
--
-- Expected output under the buggy body:
--   * ('customers', custA) as the Company A member -> ALL 4 Company A audit
--     rows, including the UNRELATED 'projects' row (leak).
--   * ('customers', custB) as the Company B member -> ALL 4 Company B audit
--     rows, including the UNRELATED 'profiles' (MFA-style) noise row (leak).
--   * cross-company probes still return 0 (RLS was never the problem).
-- After 00072 the same probes return 3 and 1 rows respectively, with the
-- unrelated rows gone (see record_activity_scope_test.sql).

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

\ir acts_fixtures.sql

\echo '=== BEFORE FIX (buggy 00071 body): Company A member, timeline of CompA customer ==='
select public.acts_set_session(public.acts_compa_uid());
set role authenticated;
select entity_type, action, left(summary, 60) as summary
  from public.record_activity('customers', public.acts_cust_a());
reset role;

\echo '=== BEFORE FIX (buggy 00071 body): Company B member, timeline of CompB customer ==='
select public.acts_set_session(public.acts_compb_uid());
set role authenticated;
select entity_type, action, left(summary, 60) as summary
  from public.record_activity('customers', public.acts_cust_b());
reset role;
select public.acts_set_session(null);

\echo '=== BEFORE FIX (buggy 00071 body): leak counts (expected: 4 and 4) ==='
select public.acts_set_session(public.acts_compa_uid());
set role authenticated;
select 'CompA customer timeline rows (buggy)' as probe,
       (select count(*) from public.record_activity('customers', public.acts_cust_a())) as count,
       'expected 3 after fix; projA + others leak' as note;
reset role;

select public.acts_set_session(public.acts_compb_uid());
set role authenticated;
select 'CompB customer timeline rows (buggy)' as probe,
       (select count(*) from public.record_activity('customers', public.acts_cust_b())) as count,
       'expected 1 after fix; profiles noise row leaks' as note;
reset role;

select public.acts_set_session(public.acts_compb_uid());
set role authenticated;
select 'Cross-company probe: CompB member on CompA customer (buggy)' as probe,
       (select count(*) from public.record_activity('customers', public.acts_cust_a())) as count,
       'expected 0 (RLS was never the problem)' as note;
reset role;
select public.acts_set_session(null);

rollback;
