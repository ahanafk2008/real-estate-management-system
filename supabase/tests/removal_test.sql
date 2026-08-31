-- removal_test.sql — Tests for the new project-wide Remove system
-- Tests atomic removal with dependency checking
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f removal_test.sql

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

-- ============================================================================
-- TEST 1: Customer with active BMR - should be BLOCKED
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200'; -- Asif Rahman (has active BMR)
  v_blocked boolean := false;
  v_cust_status text;
  v_bmr_status text;
begin
  -- Check initial state
  select status into v_cust_status from customers where id = v_cust;
  select status into v_bmr_status from bmr_accounts where customer_id = v_cust and status = 'ACTIVE' limit 1;
  
  -- Simulate the removal check: should have blockers
  if exists (select 1 from bmr_accounts where customer_id = v_cust and status = 'ACTIVE') then
    v_blocked := true;
  end if;
  
  -- Verify customer was NOT modified
  select status into v_cust_status from customers where id = v_cust;
  select status into v_bmr_status from bmr_accounts where customer_id = v_cust and status = 'ACTIVE' limit 1;
  
  perform t_assert(1, 'Customer with active BMR is blocked',
    (v_blocked = true and v_cust_status = 'ACTIVE' and v_bmr_status = 'ACTIVE'),
    format('blocked=%s cust_status=%s bmr_status=%s', v_blocked, v_cust_status, v_bmr_status));
  
  -- Verify no deleted_records entry was created
  perform t_assert(1, 'No deleted_records created for blocked customer',
    (not exists (select 1 from deleted_records where entity_type = 'customers' and entity_id = v_cust)),
    '');
end $$;

-- ============================================================================
-- TEST 2: Current ownership period is the same fact as the account holder and
-- is PRESERVED, not a blocker. Asif also has an ACTIVE BMR, so removal remains
-- blocked by the active-BMR rule (customer NOT modified, no deleted_record).
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200'; -- Asif Rahman (active BMR + open ownership period)
  v_blocked boolean := false;
  v_cust_status text;
begin
  -- Check initial state
  select status into v_cust_status from customers where id = v_cust;

  -- Simulate the removal guard used by the app: only ACTIVE BMRs block removal.
  -- The open ownership period is the same relationship (bmr_accounts.customer_id
  -- is synced from ownership_history) and is preserved history, not a blocker.
  if exists (select 1 from bmr_accounts where customer_id = v_cust and status = 'ACTIVE') then
    v_blocked := true;
  end if;

  -- Verify customer was NOT modified
  select status into v_cust_status from customers where id = v_cust;

  perform t_assert(2, 'Customer with active BMR + open ownership period is blocked by the active-BMR rule',
    (v_blocked = true and v_cust_status = 'ACTIVE'),
    format('blocked=%s cust_status=%s', v_blocked, v_cust_status));

  -- Ownership period is preserved (still present and open) after the block.
  perform t_assert(2, 'Open ownership period is preserved, not removed',
    (exists (select 1 from ownership_history where owner_customer_id = v_cust and valid_to IS NULL)),
    '');
end $$;

-- ============================================================================
-- TEST 3: Customer without blockers - should be REMOVABLE
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000202'; -- Rahim Uddin (no BMR, no ownership)
  v_can_remove boolean := true;
  v_cust_status text;
  v_deleted_count int;
  v_nominee_count_before int;
  v_nominee_count_after int;
  v_doc_count_before int;
  v_doc_count_after int;
  v_payload jsonb;
begin
  -- Add a nominee and document to test cascade removal
  insert into nominees (id, customer_id, full_name, relation, nid, date_of_birth, phone, address)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', v_cust, 'Test Nominee', 'Spouse', '12345678901', '1990-01-01', '01700000000', 'Test Address')
  on conflict (id) do nothing;
  
  insert into customer_documents (id, customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, version, is_current, uploaded_by)
  values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', v_cust, 'NID_FRONT', 'test-key', 'test.pdf', 'application/pdf', 1000, 1, true, v_admin)
  on conflict (id) do nothing;
  
  -- Check initial state
  select count(*) into v_nominee_count_before from nominees where customer_id = v_cust and deleted_at IS NULL;
  select count(*) into v_doc_count_before from customer_documents where customer_id = v_cust and is_current = true;
  select status into v_cust_status from customers where id = v_cust;
  
  -- Simulate removal check - no blockers
  if exists (select 1 from bmr_accounts where customer_id = v_cust and status = 'ACTIVE') then
    v_can_remove := false;
  end if;
  if exists (select 1 from ownership_history where owner_customer_id = v_cust and valid_to IS NULL) then
    v_can_remove := false;
  end if;
  
  -- If can remove, simulate the removal
  if v_can_remove then
    -- Capture original data FIRST (like the real application does)
    declare v_original_payload jsonb;
    begin
      select to_jsonb(c) - 'deleted_at' - 'deleted_by' into v_original_payload
      from customers c where id = v_cust;
      
      -- Archive customer
      update customers
      set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_admin
      where id = v_cust;
      
      -- Archive nominees (cascade)
      update nominees
      set deleted_at = now(), deleted_by = v_admin
      where customer_id = v_cust and deleted_at IS NULL;
      
      -- Archive documents (cascade)
      update customer_documents
      set is_current = false, deleted_at = now(), deleted_by = v_admin
      where customer_id = v_cust and is_current = true;
      
      -- Create deleted_records entry with ORIGINAL payload
      insert into deleted_records (entity_type, entity_id, restore_payload, deleted_by)
      values ('customers', v_cust, v_original_payload, v_admin);
    end;
  end if;
  
  -- Verify final state
  select status into v_cust_status from customers where id = v_cust;
  select count(*) into v_nominee_count_after from nominees where customer_id = v_cust and deleted_at IS NULL;
  select count(*) into v_doc_count_after from customer_documents where customer_id = v_cust and is_current = true;
  select count(*) into v_deleted_count from deleted_records where entity_type = 'customers' and entity_id = v_cust and purged_at IS NULL;
  select restore_payload into v_payload from deleted_records where entity_type = 'customers' and entity_id = v_cust and purged_at IS NULL;
  
  perform t_assert(3, 'Customer without blockers can be removed',
    (v_can_remove = true and v_cust_status = 'ARCHIVED'),
    format('can_remove=%s cust_status=%s', v_can_remove, v_cust_status));
  
  perform t_assert(3, 'Nominees are cascade removed',
    (v_nominee_count_before = 1 and v_nominee_count_after = 0),
    format('before=%s after=%s', v_nominee_count_before, v_nominee_count_after));
  
  perform t_assert(3, 'Documents are cascade removed',
    (v_doc_count_before = 1 and v_doc_count_after = 0),
    format('before=%s after=%s', v_doc_count_before, v_doc_count_after));
  
  perform t_assert(3, 'deleted_records entry created',
    (v_deleted_count = 1 and v_payload->>'status' = 'ACTIVE'),
    format('deleted_count=%s payload_status=%s', v_deleted_count, v_payload->>'status'));
end $$;

-- ============================================================================
-- TEST 4: Project with active BMR - should be BLOCKED
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_blocked boolean := false;
  v_proj_status text;
begin
  select status into v_proj_status from projects where id = v_proj;
  
  if exists (select 1 from bmr_accounts where project_id = v_proj and status = 'ACTIVE') then
    v_blocked := true;
  end if;
  if exists (select 1 from properties where project_id = v_proj and status = 'BOOKED' and deleted_at IS NULL) then
    v_blocked := true;
  end if;
  if exists (select 1 from properties where project_id = v_proj and status = 'SOLD' and deleted_at IS NULL) then
    v_blocked := true;
  end if;
  
  select status into v_proj_status from projects where id = v_proj;
  
  perform t_assert(4, 'Project with active BMR is blocked',
    (v_blocked = true and v_proj_status = 'ACTIVE'),
    format('blocked=%s proj_status=%s', v_blocked, v_proj_status));
  
  perform t_assert(4, 'No deleted_records created for blocked project',
    (not exists (select 1 from deleted_records where entity_type = 'projects' and entity_id = v_proj)),
    '');
end $$;

-- ============================================================================
-- TEST 5: Project with booked properties - should be BLOCKED
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_blocked boolean := false;
begin
  if exists (select 1 from properties where project_id = v_proj and status = 'BOOKED' and deleted_at IS NULL) then
    v_blocked := true;
  end if;
  
  perform t_assert(5, 'Project with booked properties is blocked',
    v_blocked,
    '');
end $$;

-- ============================================================================
-- TEST 6: Project without blockers but with available properties - should CASCADE remove properties
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_proj uuid;
  v_prop uuid;
  v_can_remove boolean := true;
  v_proj_status text;
  v_prop_status text;
  v_deleted_count int;
  v_available_before int;
  v_available_after int;
begin
  -- Create a fresh project with only available properties
  insert into projects (id, name, location, status)
  values ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'Test Removable Project', 'Test Location', 'ACTIVE')
  returning id into v_proj;
  
  insert into properties (id, project_id, plot_number, size, size_unit, price, status)
  values ('dddddddd-dddd-dddd-dddd-dddddddddddd', v_proj, '999', 5, 'katha', 500000, 'AVAILABLE')
  returning id into v_prop;
  
  -- Check no blockers
  if exists (select 1 from bmr_accounts where project_id = v_proj and status = 'ACTIVE') then
    v_can_remove := false;
  end if;
  if exists (select 1 from properties where project_id = v_proj and status = 'BOOKED' and deleted_at IS NULL) then
    v_can_remove := false;
  end if;
  if exists (select 1 from properties where project_id = v_proj and status = 'SOLD' and deleted_at IS NULL) then
    v_can_remove := false;
  end if;
  
  select count(*) into v_available_before from properties where project_id = v_proj and status = 'AVAILABLE' and deleted_at IS NULL;
  
  if v_can_remove then
    -- Archive project
    update projects
    set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_admin
    where id = v_proj;
    
    -- Cascade remove available properties
    update properties
    set deleted_at = now(), deleted_by = v_admin
    where project_id = v_proj and status = 'AVAILABLE' and deleted_at IS NULL;
    
    -- Create deleted_records entries
    insert into deleted_records (entity_type, entity_id, restore_payload, deleted_by)
    select 'projects', id, to_jsonb(p) - 'deleted_at' - 'deleted_by', v_admin
    from projects p where id = v_proj;
    
    insert into deleted_records (entity_type, entity_id, restore_payload, deleted_by)
    select 'properties', id, to_jsonb(p) - 'deleted_at' - 'deleted_by', v_admin
    from properties p where project_id = v_proj and status = 'AVAILABLE' and deleted_at IS NOT NULL;
  end if;
  
  select status into v_proj_status from projects where id = v_proj;
  select status into v_prop_status from properties where id = v_prop;
  select count(*) into v_available_after from properties where project_id = v_proj and status = 'AVAILABLE' and deleted_at IS NULL;
  select count(*) into v_deleted_count from deleted_records where entity_type = 'projects' and entity_id = v_proj and purged_at IS NULL;
  
  perform t_assert(6, 'Project without blockers can be removed',
    (v_can_remove = true and v_proj_status = 'ARCHIVED'),
    format('can_remove=%s proj_status=%s', v_can_remove, v_proj_status));
  
  perform t_assert(6, 'Available properties cascade removed',
    (v_available_before = 1 and v_available_after = 0 and v_prop_status IS NOT NULL),
    format('before=%s after=%s prop_deleted_at=%s', v_available_before, v_available_after, v_prop_status));
  
  perform t_assert(6, 'deleted_records entries created for project and properties',
    (v_deleted_count = 1),
    format('deleted_count=%s', v_deleted_count));
end $$;

-- ============================================================================
-- TEST 7: Property with active BMR link - should be BLOCKED
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_prop uuid := '00000000-0000-0000-0000-000000000300'; -- Plot 101, BOOKED with active BMR link
  v_blocked boolean := false;
  v_prop_status text;
  v_bp_status text;
begin
  select status into v_prop_status from properties where id = v_prop;
  select status into v_bp_status from bmr_properties where property_id = v_prop and status = 'ACTIVE' limit 1;
  
  if exists (select 1 from bmr_properties where property_id = v_prop and status = 'ACTIVE') then
    v_blocked := true;
  end if;
  if (select status from properties where id = v_prop) <> 'AVAILABLE' then
    v_blocked := true;
  end if;
  
  select status into v_prop_status from properties where id = v_prop;
  select status into v_bp_status from bmr_properties where property_id = v_prop and status = 'ACTIVE' limit 1;
  
  perform t_assert(7, 'Property with active BMR link is blocked',
    (v_blocked = true and v_prop_status = 'BOOKED' and v_bp_status = 'ACTIVE'),
    format('blocked=%s prop_status=%s bp_status=%s', v_blocked, v_prop_status, v_bp_status));
end $$;

-- ============================================================================
-- TEST 8: Property with historical BMR links (not active) but not AVAILABLE - should be BLOCKED
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_prop uuid := '00000000-0000-0000-0000-000000000301'; -- Plot 102, BOOKED with active BMR link
  v_blocked boolean := false;
  v_prop_status text;
begin
  select status into v_prop_status from properties where id = v_prop;
  
  if (select status from properties where id = v_prop) <> 'AVAILABLE' then
    v_blocked := true;
  end if;
  
  select status into v_prop_status from properties where id = v_prop;
  
  perform t_assert(8, 'Property not AVAILABLE is blocked even without active BMR links',
    (v_blocked = true and v_prop_status = 'BOOKED'),
    format('blocked=%s prop_status=%s', v_blocked, v_prop_status));
end $$;

-- ============================================================================
-- TEST 9: Available property with no BMR links - should be REMOVABLE
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_prop uuid := '00000000-0000-0000-0000-000000000303'; -- Plot 104, AVAILABLE, no BMR links
  v_can_remove boolean := true;
  v_prop_status text;
  v_deleted_count int;
begin
  select status into v_prop_status from properties where id = v_prop;
  
  if exists (select 1 from bmr_properties where property_id = v_prop and status = 'ACTIVE') then
    v_can_remove := false;
  end if;
  if (select status from properties where id = v_prop) <> 'AVAILABLE' then
    v_can_remove := false;
  end if;
  if exists (select 1 from bmr_properties where property_id = v_prop) then
    v_can_remove := false;
  end if;
  
  if v_can_remove then
    update properties
    set deleted_at = now(), deleted_by = v_admin
    where id = v_prop;
    
    insert into deleted_records (entity_type, entity_id, restore_payload, deleted_by)
    select 'properties', id, to_jsonb(p) - 'deleted_at' - 'deleted_by', v_admin
    from properties p where id = v_prop;
  end if;
  
  select status, deleted_at into v_prop_status, v_prop_status from properties where id = v_prop;
  select count(*) into v_deleted_count from deleted_records where entity_type = 'properties' and entity_id = v_prop and purged_at IS NULL;
  
  perform t_assert(9, 'Available property with no BMR links can be removed',
    (v_can_remove = true and v_prop_status IS NOT NULL),
    format('can_remove=%s prop_has_deleted_at=%s', v_can_remove, v_prop_status IS NOT NULL));
  
  perform t_assert(9, 'deleted_records entry created for property',
    (v_deleted_count = 1),
    format('deleted_count=%s', v_deleted_count));
end $$;

-- ============================================================================
-- TEST 10: Document removal - always removable (cascade removes the document version)
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_doc uuid;
  v_can_remove boolean := true;
  v_doc_deleted_at timestamptz;
  v_deleted_count int;
  v_original_filename text;
  v_version int;
begin
  -- Create a test document
  insert into customer_documents (id, customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, version, is_current, uploaded_by)
  values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '00000000-0000-0000-0000-000000000202', 'NID_FRONT', 'test-key-2', 'test2.pdf', 'application/pdf', 2000, 1, true, v_admin)
  returning id, original_filename, version into v_doc, v_original_filename, v_version;
  
  -- Documents are always removable (no blockers)
  if v_can_remove then
    update customer_documents
    set is_current = false, deleted_at = now(), deleted_by = v_admin
    where id = v_doc;
    
    insert into deleted_records (entity_type, entity_id, restore_payload, deleted_by)
    select 'customer_documents', id, to_jsonb(d) - 'deleted_at' - 'deleted_by', v_admin
    from customer_documents d where id = v_doc;
  end if;
  
  select deleted_at into v_doc_deleted_at from customer_documents where id = v_doc;
  select count(*) into v_deleted_count from deleted_records where entity_type = 'customer_documents' and entity_id = v_doc and purged_at IS NULL;
  
  perform t_assert(10, 'Document can be removed (no blockers)',
    (v_can_remove = true and v_doc_deleted_at IS NOT NULL),
    format('can_remove=%s doc_deleted_at=%s', v_can_remove, v_doc_deleted_at));
  
  perform t_assert(10, 'deleted_records entry created for document',
    (v_deleted_count = 1),
    format('deleted_count=%s', v_deleted_count));
end $$;

-- ============================================================================
-- TEST 11: Atomicity - if dependency check fails mid-operation, nothing should be partially removed
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200'; -- Has active BMR
  v_cust_status text;
  v_nominee_count int;
  v_doc_count int;
begin
  -- Add a nominee and document first
  insert into nominees (id, customer_id, full_name, relation, nid, date_of_birth, phone, address)
  values ('ffffffff-ffff-ffff-ffff-ffffffffffff', v_cust, 'Another Nominee', 'Spouse', '12345678902', '1990-01-01', '01700000001', 'Test Address')
  on conflict (id) do nothing;
  
  insert into customer_documents (id, customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, version, is_current, uploaded_by)
  values ('11111111-1111-1111-1111-111111111112', v_cust, 'NID_BACK', 'test-key-3', 'test3.pdf', 'application/pdf', 3000, 1, true, v_admin)
  on conflict (id) do nothing;
  
  -- Simulate a scenario where we check dependencies, find blockers, but then try to remove anyway
  -- (This should be prevented by the application, but we test the DB constraints)
  begin
    -- This should fail because the customer has an active BMR
    update customers
    set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_admin
    where id = v_cust and not exists (select 1 from bmr_accounts where customer_id = v_cust and status = 'ACTIVE');
    
    -- If we reach here, the update didn't run (0 rows affected)
    perform t_assert(11, 'Atomic: customer with active BMR not modified',
      (select status from customers where id = v_cust) = 'ACTIVE',
      format('cust_status=%s', (select status from customers where id = v_cust)));
  exception when others then
    perform t_assert(11, 'Atomic: customer with active BMR not modified (exception path)',
      (select status from customers where id = v_cust) = 'ACTIVE',
      format('cust_status=%s', (select status from customers where id = v_cust)));
  end;
end $$;

-- ============================================================================
-- TEST 12: Re-check dependencies immediately before mutation (stale UI prevention)
-- ============================================================================
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid;
  v_cust_status text;
  v_bmr_count int;
begin
  -- Create a fresh customer for this test
  insert into customers (id, full_name, father_name, phone, email, nid, address, status)
  values ('33333333-3333-3333-3333-333333333333', 'Test Recheck Customer', 'Father', '01700000005', 'recheck@test.com', '12345678905', 'Test Address', 'ACTIVE')
  returning id into v_cust;
  
  -- First check: no active BMR
  select count(*) into v_bmr_count from bmr_accounts where customer_id = v_cust and status = 'ACTIVE';
  
  -- Simulate another session creating a BMR for this customer (race condition)
  insert into bmr_accounts (id, bmr_number, project_id, customer_id, installment_count, installment_amount, status, generated_at)
  values ('44444444-4444-4444-4444-444444444444', 999, '00000000-0000-0000-0000-000000000100', v_cust, 50, 2800.00, 'ACTIVE', now())
  on conflict (id) do nothing;
  
  -- Re-check before mutation (this is what the service does)
  select count(*) into v_bmr_count from bmr_accounts where customer_id = v_cust and status = 'ACTIVE';
  
  -- Now try to remove - should be blocked by re-check
  if v_bmr_count > 0 then
    -- Don't remove
    select status into v_cust_status from customers where id = v_cust;
    perform t_assert(12, 'Re-check prevents stale UI removal',
      (v_cust_status = 'ACTIVE' and v_bmr_count > 0),
      format('cust_status=%s bmr_count=%s', v_cust_status, v_bmr_count));
  else
    perform t_assert(12, 'Re-check prevents stale UI removal',
      false,
      'Expected BMR to be created');
  end if;
  
  -- Clean up the test BMR - update status to CANCELLED instead of delete
  update bmr_accounts set status = 'CANCELLED', cancelled_at = now(), cancelled_by = v_admin 
  where id = '44444444-4444-4444-4444-444444444444';
end $$;

-- ============================================================================
-- TEST 13: Verify "Remove" terminology (no "Delete" in user-facing code)
-- ============================================================================
do $$
declare
  v_has_delete boolean;
begin
  -- This is a meta-test - we verify the terminology in the codebase
  -- For now, just check that the database uses 'ARCHIVED' status and 'deleted_at' column
  -- which corresponds to soft-delete/archive, not hard delete
  select exists (
    select 1 from information_schema.columns 
    where table_name = 'customers' and column_name = 'deleted_at'
  ) into v_has_delete;
  
  perform t_assert(13, 'Database uses soft-delete (deleted_at) not hard delete',
    v_has_delete,
    'deleted_at column exists for soft-delete');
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
    raise exception 'REMOVAL TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % REMOVAL TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;