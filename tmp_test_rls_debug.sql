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

create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

create or replace function public.try_count_sensitive(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

-- 1) anon
reset role;
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claim.role', '', false);
set role anon;
select 'Testing anon...';

\i supabase/tests/security_rls_test.sql

-- Print results
select test_no, name, case when passed then 'PASS' else 'FAIL' end as result, detail
  from test_results order by test_no;

rollback;