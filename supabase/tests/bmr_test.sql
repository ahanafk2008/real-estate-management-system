-- bmr_test.sql — STAGE 6: BMR creation + property linking database tests.
--
-- Exercises create_bmr and link_plot_to_bmr through the same path the app
-- uses. Runs in a single transaction that ROLLS BACK at the end;
-- expected-error cases are caught inside DO blocks.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f bmr_test.sql

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

create temp table test_results (
  id      serial primary key,
  test_no int,
  name    text,
  passed  boolean,
  detail  text
);

create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- ---------------------------------------------------------------------------
-- 1. Valid creation: ACTIVE account, sequence number, 50 installments,
--    initial owner, audit, and a valid plot link.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_status text; v_number bigint; v_max_before bigint;
  v_inst int; v_inst_amt numeric; v_inst_min int; v_inst_max int;
  v_owners int; v_owner uuid; v_valid_to timestamp; v_audits int;
  v_link uuid; v_prop_status text; v_bp_status text;
begin
  select max(bmr_number::bigint) into v_max_before from bmr_accounts;
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  select status, bmr_number::bigint into v_status, v_number from bmr_accounts where id = v_bmr;
  select count(*), min(amount), min(installment_no), max(installment_no)
    into v_inst, v_inst_amt, v_inst_min, v_inst_max from installments where bmr_id = v_bmr;
  select count(*) into v_owners from ownership_history where bmr_id = v_bmr;
  select owner_customer_id, valid_to into v_owner, v_valid_to from ownership_history
    where bmr_id = v_bmr order by id desc limit 1;
  select count(*) into v_audits from audit_logs
    where action = 'CREATE' and entity_type = 'bmr_accounts' and entity_id = v_bmr;
  insert into public.properties (id, project_id, plot_number, price, status)
  values ('00000000-0000-0000-0000-000000000305', '00000000-0000-0000-0000-000000000100', 'T1', 450000, 'AVAILABLE');
  v_link := public.link_plot_to_bmr(v_bmr, '00000000-0000-0000-0000-000000000305', current_date, 50000.00, v_admin);
  select status into v_prop_status from properties where id = '00000000-0000-0000-0000-000000000305';
  select status into v_bp_status from bmr_properties where id = v_link;
  perform t_assert(1, 'Valid BMR creation: account, sequence number, installments, owner, audit, link',
    (v_status = 'ACTIVE' and v_number > v_max_before and v_inst = 50 and v_inst_amt = 2800.00
     and v_inst_min = 1 and v_inst_max = 50 and v_owners = 1 and v_owner = v_cust
     and v_valid_to is null and v_audits = 1 and v_link is not null
     and v_prop_status = 'BOOKED' and v_bp_status = 'ACTIVE'),
    format('status=%s number=%s max_before=%s inst=%s amt=%s nos=%s-%s owners=%s owner=%s valid_to=%s audits=%s link=%s prop=%s bp=%s',
      v_status, v_number, v_max_before, v_inst, v_inst_amt, v_inst_min, v_inst_max,
      v_owners, v_owner, v_valid_to, v_audits, v_link, v_prop_status, v_bp_status));
end $$;

-- ---------------------------------------------------------------------------
-- 2. BMR numbers come from the sequence: consecutive, distinct, increasing.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_c1 uuid := '00000000-0000-0000-0000-000000000200';
  v_c2 uuid := '00000000-0000-0000-0000-000000000201';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_b1 uuid; v_b2 uuid; v_n1 bigint; v_n2 bigint;
begin
  v_b1 := public.create_bmr(v_c1, v_proj, 2800.00, v_admin);
  v_b2 := public.create_bmr(v_c2, v_proj, 2800.00, v_admin);
  select bmr_number::bigint into v_n1 from bmr_accounts where id = v_b1;
  select bmr_number::bigint into v_n2 from bmr_accounts where id = v_b2;
  perform t_assert(2, 'BMR numbers generated from the database sequence',
    (v_n2 = v_n1 + 1), format('n1=%s n2=%s', v_n1, v_n2));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Nonexistent and null customer rejected; nothing written.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_blocked1 boolean := false; v_blocked2 boolean := false;
  v_bmr_count int; v_inst_count int;
begin
  select count(*) into v_bmr_count from bmr_accounts;
  select count(*) into v_inst_count from installments;
  begin
    perform public.create_bmr('11111111-1111-1111-1111-111111111111', v_proj, 2800.00, v_admin);
    v_blocked1 := false;
  exception when others then
    v_blocked1 := true;
  end;
  begin
    perform public.create_bmr(null, v_proj, 2800.00, v_admin);
    v_blocked2 := false;
  exception when others then
    v_blocked2 := true;
  end;
  perform t_assert(3, 'Nonexistent and null customer rejected, no rows written',
    (v_blocked1 and v_blocked2
     and (select count(*) from bmr_accounts) = v_bmr_count
     and (select count(*) from installments) = v_inst_count),
    format('missing=%s null=%s', v_blocked1, v_blocked2));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Nonexistent property rejected; no link written.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_blocked boolean := false; v_links int;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  select count(*) into v_links from bmr_properties where bmr_id = v_bmr;
  begin
    perform public.link_plot_to_bmr(v_bmr, '11111111-1111-1111-1111-111111111111', current_date, 50000.00, v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(4, 'Nonexistent property rejected, no link written',
    (v_blocked and (select count(*) from bmr_properties where bmr_id = v_bmr) = v_links),
    format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 5. A property already actively linked to another BMR is rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000202';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_blocked boolean := false;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  begin
    perform public.link_plot_to_bmr(v_bmr, '00000000-0000-0000-0000-000000000300', current_date, 50000.00, v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(5, 'Property already actively linked rejected',
    v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 6. A property from a different project cannot be linked (REQ 7).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_blocked boolean := false;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  insert into public.projects (id, name, status)
  values ('00000000-0000-0000-0000-000000000900', 'Fake Other Project', 'ACTIVE');
  insert into public.properties (id, project_id, plot_number, price, status)
  values ('00000000-0000-0000-0000-000000000999', '00000000-0000-0000-0000-000000000900', 'X1', 100000, 'AVAILABLE');
  begin
    perform public.link_plot_to_bmr(v_bmr, '00000000-0000-0000-0000-000000000999', current_date, 50000.00, v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(6, 'Project mismatch between BMR and property rejected',
    v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 7. A failed link rolls back fully (no link, plot stays AVAILABLE).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_blocked boolean := false; v_prop_status text;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  begin
    perform public.link_plot_to_bmr(v_bmr, '00000000-0000-0000-0000-000000000303', current_date, -1, v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  select status into v_prop_status from properties where id = '00000000-0000-0000-0000-000000000303';
  perform t_assert(7, 'Failed link rolls back fully',
    (v_blocked and (select count(*) from bmr_properties where bmr_id = v_bmr) = 0
     and v_prop_status = 'AVAILABLE'),
    format('blocked=%s prop=%s', v_blocked, v_prop_status));
end $$;

-- ---------------------------------------------------------------------------
-- 8. History is preserved: cancelling a BMR keeps the link row (CANCELLED)
--    and the plot cannot be re-linked while BOOKED.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_link uuid; v_bp_status text; v_prop_status text; v_blocked boolean := false;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  v_link := public.link_plot_to_bmr(v_bmr, '00000000-0000-0000-0000-000000000303', current_date, 50000.00, v_admin);
  perform public.cancel_bmr(v_bmr, 'bmr-test: history', v_admin);
  select status into v_bp_status from bmr_properties where id = v_link;
  select status into v_prop_status from properties where id = '00000000-0000-0000-0000-000000000303';
  begin
    perform public.link_plot_to_bmr(
      public.create_bmr('00000000-0000-0000-0000-000000000201', v_proj, 2800.00, v_admin),
      '00000000-0000-0000-0000-000000000303', current_date, 50000.00, v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(8, 'Historical link preserved and re-link prevented while BOOKED',
    (v_bp_status = 'CANCELLED' and v_prop_status = 'BOOKED' and v_blocked),
    format('bp=%s prop=%s re-link-blocked=%s', v_bp_status, v_prop_status, v_blocked));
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
    raise exception 'BMR TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % BMR TESTS PASSED', v_total;
end $$;

rollback;
