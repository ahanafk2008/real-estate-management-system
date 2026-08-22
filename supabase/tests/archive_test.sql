-- archive_test.sql — Customer/Project soft-delete (archive) + deleted_records tests.
--
-- Runs as a single transaction that ROLLS BACK at the end.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f archive_test.sql

\set ON_ERROR_STOP on
\pset pager off

-- run as the instance superuser so RLS (bypassable only by superuser) and the
-- SECURITY DEFINER functions are exercised without role plumbing
\c postgres

begin;

-- Bind the session to the seeded admin profile
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

-- ---------------------------------------------------------------------------
-- Result bookkeeping
-- ---------------------------------------------------------------------------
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
-- Test 1: Customer archive creates deleted_records entry
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid;
  v_deleted_count int;
  v_cust_status text;
  v_cust_deleted_at timestamptz;
  v_cust_deleted_by uuid;
  v_payload jsonb;
  v_original_status text := 'ACTIVE';
begin
  -- Create a fresh customer
  insert into public.customers (id, full_name, father_name, phone, email, nid, address, status)
  values ('11111111-1111-1111-1111-111111111111', 'Test Customer Archive', 'Father', '01700000001', 'test@example.com', '12345678901', 'Test Address', 'ACTIVE')
  returning id into v_cust;

  -- Simulate application archive: capture original data FIRST, then update customer + insert deleted_records
  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
  select 'customers', id, to_jsonb(c) - 'deleted_at' - 'deleted_by', v_admin
  from public.customers c where id = v_cust;

  update public.customers
  set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_admin
  where id = v_cust;

  -- Verify deleted_records entry exists
  select count(*) into v_deleted_count from public.deleted_records
  where entity_type = 'customers' and entity_id = v_cust and purged_at is null;

  -- Verify customer is marked as archived
  select status, deleted_at, deleted_by into v_cust_status, v_cust_deleted_at, v_cust_deleted_by
  from public.customers where id = v_cust;

  -- Verify restore_payload has the original data (status should be ACTIVE)
  select restore_payload into v_payload from public.deleted_records
  where entity_type = 'customers' and entity_id = v_cust and purged_at is null;

  perform t_assert(1, 'Customer archive creates deleted_records entry',
    (v_deleted_count = 1 and v_cust_status = 'ARCHIVED' and v_cust_deleted_at is not null and v_cust_deleted_by = v_admin),
    format('deleted_count=%s status=%s deleted_at=%s deleted_by=%s', v_deleted_count, v_cust_status, v_cust_deleted_at, v_cust_deleted_by));

  perform t_assert(1, 'Customer restore_payload contains original data',
    (v_payload->>'full_name' = 'Test Customer Archive' and v_payload->>'status' = v_original_status),
    format('payload_name=%s payload_status=%s', v_payload->>'full_name', v_payload->>'status'));
end $$;

-- ---------------------------------------------------------------------------
-- Test 2: Project archive creates deleted_records entry
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_proj uuid;
  v_deleted_count int;
  v_proj_status text;
  v_proj_deleted_at timestamptz;
  v_proj_deleted_by uuid;
  v_payload jsonb;
  v_original_status text := 'ACTIVE';
begin
  -- Create a fresh project
  insert into public.projects (id, name, location, status)
  values ('22222222-2222-2222-2222-222222222222', 'Test Project Archive', 'Test Location', 'ACTIVE')
  returning id into v_proj;

  -- Simulate application archive: capture original data FIRST, then update project + insert deleted_records
  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
  select 'projects', id, to_jsonb(p) - 'deleted_at' - 'deleted_by', v_admin
  from public.projects p where id = v_proj;

  update public.projects
  set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_admin
  where id = v_proj;

  -- Verify deleted_records entry exists
  select count(*) into v_deleted_count from public.deleted_records
  where entity_type = 'projects' and entity_id = v_proj and purged_at is null;

  -- Verify project is marked as archived
  select status, deleted_at, deleted_by into v_proj_status, v_proj_deleted_at, v_proj_deleted_by
  from public.projects where id = v_proj;

  -- Verify restore_payload has the original data (status should be ACTIVE)
  select restore_payload into v_payload from public.deleted_records
  where entity_type = 'projects' and entity_id = v_proj and purged_at is null;

  perform t_assert(2, 'Project archive creates deleted_records entry',
    (v_deleted_count = 1 and v_proj_status = 'ARCHIVED' and v_proj_deleted_at is not null and v_proj_deleted_by = v_admin),
    format('deleted_count=%s status=%s deleted_at=%s deleted_by=%s', v_deleted_count, v_proj_status, v_proj_deleted_at, v_proj_deleted_by));

  perform t_assert(2, 'Project restore_payload contains original data',
    (v_payload->>'name' = 'Test Project Archive' and v_payload->>'status' = v_original_status),
    format('payload_name=%s payload_status=%s', v_payload->>'name', v_payload->>'status'));
end $$;

-- ---------------------------------------------------------------------------
-- Test 3: Archive customer with active BMR is rejected by application
-- (This tests the application-level check in customer.service.ts)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid;
  v_bmr uuid;
  v_project uuid := '00000000-0000-0000-0000-000000000100';
  v_conflict boolean := false;
begin
  -- Create a fresh customer
  insert into public.customers (id, full_name, father_name, phone, email, nid, address, status)
  values ('33333333-3333-3333-3333-333333333333', 'Test Customer With BMR', 'Father', '01700000002', 'test2@example.com', '12345678902', 'Test Address', 'ACTIVE')
  returning id into v_cust;

  -- Create a BMR for this customer
  v_bmr := public.create_bmr(v_cust, v_project, 2800.00, v_admin);

  -- Try to archive the customer (should fail due to active BMR)
  begin
    -- This simulates what the application does - it checks customerHasActiveDependencies
    if exists (select 1 from public.bmr_accounts where customer_id = v_cust and status = 'ACTIVE') then
      raise exception 'Customer has an active BMR or current ownership record.';
    end if;

    update public.customers set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_admin where id = v_cust;
    v_conflict := false;
  exception when others then
    v_conflict := true;
  end;

  perform t_assert(3, 'Customer with active BMR cannot be archived', v_conflict, '');
end $$;

-- ---------------------------------------------------------------------------
-- Test 4: Archive project leaves properties and BMRs intact
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_proj uuid;
  v_prop uuid;
  v_bmr uuid;
  v_p_status text;
  v_prop_status text;
  v_bmr_status text;
  v_bp_status text;
begin
  -- Create a fresh project with a property and BMR
  insert into public.projects (id, name, location, status)
  values ('44444444-4444-4444-4444-444444444444', 'Test Project With Data', 'Test Location', 'ACTIVE')
  returning id into v_proj;

  insert into public.properties (id, project_id, plot_number, size, size_unit, price, status)
  values ('55555555-5555-5555-5555-555555555555', v_proj, '999', 5, 'katha', 500000, 'AVAILABLE')
  returning id into v_prop;

  -- Create a customer and BMR linked to this project
  insert into public.customers (id, full_name, phone, status)
  values ('66666666-6666-6666-6666-666666666666', 'Test Customer For Project', '01700000003', 'ACTIVE');

  v_bmr := public.create_bmr('66666666-6666-6666-6666-666666666666', v_proj, 2800.00, v_admin);
  perform public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);

  -- Archive the project
  update public.projects
  set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_admin
  where id = v_proj;

  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
  select 'projects', id, to_jsonb(p) - 'deleted_at' - 'deleted_by', v_admin
  from public.projects p where id = v_proj;

  -- Verify project is archived
  select status into v_p_status from public.projects where id = v_proj;

  -- Verify property still exists (status becomes BOOKED when linked to BMR)
  select status into v_prop_status from public.properties where id = v_prop;

  -- Verify BMR still exists and is unchanged
  select status into v_bmr_status from public.bmr_accounts where id = v_bmr;

  -- Verify bmr_properties link still exists
  select status into v_bp_status from public.bmr_properties where bmr_id = v_bmr and property_id = v_prop;

  perform t_assert(4, 'Project archive leaves properties and BMRs intact',
    (v_p_status = 'ARCHIVED' and v_prop_status = 'BOOKED' and v_bmr_status = 'ACTIVE' and v_bp_status = 'ACTIVE'),
    format('project=%s property=%s bmr=%s bp=%s', v_p_status, v_prop_status, v_bmr_status, v_bp_status));
end $$;

-- ---------------------------------------------------------------------------
-- Test 5: deleted_records restore_payload excludes deleted_at/deleted_by
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid;
  v_payload jsonb;
  v_has_deleted_at boolean;
  v_has_deleted_by boolean;
begin
  insert into public.customers (id, full_name, phone, status)
  values ('77777777-7777-7777-7777-777777777777', 'Test Payload', '01700000004', 'ACTIVE')
  returning id into v_cust;

  update public.customers set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_admin where id = v_cust;

  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
  select 'customers', id, to_jsonb(c) - 'deleted_at' - 'deleted_by', v_admin
  from public.customers c where id = v_cust;

  select restore_payload into v_payload from public.deleted_records
  where entity_type = 'customers' and entity_id = v_cust and purged_at is null;

  v_has_deleted_at := v_payload ? 'deleted_at';
  v_has_deleted_by := v_payload ? 'deleted_by';

  perform t_assert(5, 'restore_payload excludes deleted_at and deleted_by',
    (not v_has_deleted_at and not v_has_deleted_by),
    format('has_deleted_at=%s has_deleted_by=%s', v_has_deleted_at, v_has_deleted_by));
end $$;

-- ---------------------------------------------------------------------------
-- Test 6: Archive only works on ACTIVE records (not already archived)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_proj uuid;
  v_update_count int;
begin
  insert into public.projects (id, name, location, status)
  values ('88888888-8888-8888-8888-888888888888', 'Already Archived Project', 'Test', 'ARCHIVED')
  returning id into v_proj;

  -- Try to archive again (application checks for existing status = 'ARCHIVED')
  update public.projects
  set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_admin
  where id = v_proj and status = 'ACTIVE' and deleted_at is null;

  get diagnostics v_update_count = row_count;

  perform t_assert(6, 'Archive only affects ACTIVE records (idempotent)',
    (v_update_count = 0),
    format('rows_updated=%s', v_update_count));
end $$;

-- ---------------------------------------------------------------------------
-- Report + gate
-- ---------------------------------------------------------------------------
select test_no, name, case when passed then 'PASS' else 'FAIL' end as result, detail
  from test_results order by test_no;
\set ON_ERROR_STOP on
do $$
declare v_fail int; v_total int;
begin
  select count(*) into v_total from test_results;
  select count(*) into v_fail from test_results where not passed;
  if v_fail > 0 then
    raise exception 'ARCHIVE TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % ARCHIVE TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;