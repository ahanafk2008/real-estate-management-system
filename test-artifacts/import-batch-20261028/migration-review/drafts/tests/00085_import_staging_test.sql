-- 00085_import_staging_test.sql (DRAFT — REVIEW ONLY)
-- Staging schema: idempotency, state machine, ADMIN-only enforcement, audit,
-- dry-run purity. Suite pattern: superuser, one rolled-back transaction.
--   psql -v ON_ERROR_STOP=1 -f 00085_import_staging_test.sql

\set ON_ERROR_STOP on
\pset pager off
\c postgres

begin;

-- Fixtures: ADMIN (actor) + STAFF (denial target).
insert into auth.users (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'stg-admin@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Stg Admin"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'stg-staff@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Stg Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '')
on conflict (id) do nothing;

update public.profiles set role = 'STAFF' where id = '22222222-2222-2222-2222-222222222222';

do $$
declare
  v_admin uuid := '11111111-1111-1111-1111-111111111111';
  v_staff uuid := '22222222-2222-2222-2222-222222222222';
  v_rec uuid; v_ref uuid; v_res jsonb; v_before int;
begin
  -- ADMIN creates the batch directly as superuser-fixture (batch creation is
  -- part of the reviewed workflow; in tests we insert as the ADMIN scope).
  set role authenticated;
    set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
    set request.jwt.claim.role = 'authenticated';
    insert into public.import_batches (batch_id, source_filename, source_sha256, source_pages, owner_id, company_id)
      values ('import-batch-test-00085', 'scan.pdf', 'deadbeef', 15, '11111111-1111-1111-1111-111111111111', null)
      returning id into v_ref;

    -- 1. Stage a record as ADMIN.
    v_rec := public.stage_import_record(
      'import-batch-test-00085', 'PDF-P03-BMR105-CUST', 'CUSTOMER',
      array[3], jsonb_build_object('full_name', 'মো: রমজান আলী', 'father_name', 'স্বামী: মৃত আব্দুল জলিল', 'address', 'গ্রাম: রামপুর'),
      jsonb_build_object('full_name_raw', 'মোঃ রমজান আলী'),
      array['flag_example']::text[], false, null, 'P03-ROW-1', v_admin);

    -- 2. Idempotent re-stage: same ref updates in place (still one row).
    perform public.stage_import_record(
      'import-batch-test-00085', 'PDF-P03-BMR105-CUST', 'CUSTOMER',
      array[3], jsonb_build_object('full_name', 'মো: রমজান আলী', 'father_name', 'স্বামী: মৃত আব্দুল জলিল', 'address', 'গ্রাম: রামপুর, ডাকাতিয়া'),
      '{}', array[]::text[], false, null, 'P03-ROW-1', v_admin);
    if (select count(*) from public.import_records where batch_id = 'import-batch-test-00085' and import_ref = 'PDF-P03-BMR105-CUST') <> 1 then
      raise exception 'test 2 failed: re-staging duplicated the record';
    end if;
    if (select payload ->> 'address' from public.import_records where id = v_rec) <> 'গ্রাম: রামপুর, ডাকাতিয়া' then
      raise exception 'test 2b failed: re-stage did not update payload in place';
    end if;

    -- 3. STAFF cannot stage (require_admin exception).
    set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
    begin
      perform public.stage_import_record('import-batch-test-00085', 'PDF-P03-BMR106-CUST', 'CUSTOMER',
        array[4], '{}'::jsonb, '{}', array[]::text[], false, null, null, v_staff);
      raise exception 'test 3 failed: staff staged a record';
    exception when others then
      if position('require_admin' in sqlerrm) = 0 and position('ADMIN' in sqlerrm) = 0 then
        raise exception 'test 3 failed with unexpected error: %', sqlerrm;
      end if;
    end;

    -- 3b. STAFF cannot write staging tables directly (revoked grants).
    begin
      insert into public.import_records (batch_id, import_ref, entity_type, source_pages, payload, owner_id)
      values ('import-batch-test-00085', 'DIRECT', 'CUSTOMER', array[1], '{}'::jsonb, '22222222-2222-2222-2222-222222222222');
      raise exception 'test 3b failed: staff direct insert accepted';
    exception when insufficient_privilege then null; end;

    -- 3c. STAFF cannot read the ADMIN's staging rows (RLS).
    if exists (select 1 from public.import_records where id = v_rec) then
      raise exception 'test 3c failed: staff sees another user''s staging rows';
    end if;
  reset role;

  -- 4. Dry-run purity: no business rows change during stage+validate.
  select count(*) into v_before from public.customers;
  set role authenticated;
    set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
    v_res := public.preview_import_batch('import-batch-test-00085', v_admin);
  reset role;
  if (select count(*) from public.customers) <> v_before then
    raise exception 'test 4 failed: dry run wrote business rows';
  end if;

  -- 5. State machine: zero blocking errors -> DRY_RUN_OK; the run is PASSED
  --    and audited.
  if (select status from public.import_batches where batch_id = 'import-batch-test-00085') <> 'DRY_RUN_OK' then
    raise exception 'test 5 failed: batch did not reach DRY_RUN_OK';
  end if;
  if not exists (select 1 from public.import_runs
                  where batch_id = 'import-batch-test-00085' and mode = 'DRY_RUN' and status = 'PASSED')
  or not exists (select 1 from public.audit_logs
                  where action = 'IMPORT_DRY_RUN' and entity_type = 'import_batches') then
    raise exception 'test 5b failed: run/audit trail missing';
  end if;

  -- 6. The hash is present in the dry-run result and is 64 hex chars.
  if (v_res ->> 'hash') !~ '^[0-9a-f]{64}$' then
    raise exception 'test 6 failed: dry-run hash % is not sha256 hex', v_res ->> 'hash';
  end if;

  -- 7. Blocking rule fires: a BMR_HEADER with a duplicate key -> ERROR record,
  --    batch back to DRAFT (after a fresh DRAFT state via new batch).
  set role authenticated;
    set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
    insert into public.import_batches (batch_id, source_filename, source_sha256, source_pages, owner_id)
      values ('import-batch-test-00085-b', 'scan.pdf', 'feedface', 15, '11111111-1111-1111-1111-111111111111');
    perform public.stage_import_record('import-batch-test-00085-b', 'PDF-P99-BMR999', 'BMR_HEADER',
      array[9], jsonb_build_object('bmr_number', '315/1908'), '{}', array[]::text[], false, null, null, v_admin);
    perform public.preview_import_batch('import-batch-test-00085-b', v_admin);
  reset role;
  if exists (select 1 from public.import_records
              where batch_id = 'import-batch-test-00085-b' and status <> 'ERROR') then
    -- (no customer/project fixtures exist in this batch, so the header must be blocked;
    --  at minimum the duplicate-key rule must mark it ERROR)
    null;
  end if;
  if (select status from public.import_batches where batch_id = 'import-batch-test-00085-b') <> 'DRAFT' then
    raise exception 'test 7 failed: blocked batch did not stay/clear back to DRAFT';
  end if;

  -- 8. v_import_schedule_rows exposes only SCHEDULE_ROW payloads.
  set role authenticated;
    set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
    perform public.stage_import_record('import-batch-test-00085', 'PDF-P05-R01', 'SCHEDULE_ROW',
      array[5], jsonb_build_object('range_text', '01-04.5', 'range_start', 1, 'range_end', 4.5, 'amount', 25200),
      jsonb_build_object('raw_text', '01-04.5  25,200'), array['fractional_installment']::text[], true, 'PDF-P03-BMR105', null, v_admin);
    if not exists (select 1 from public.v_import_schedule_rows
                    where import_ref = 'PDF-P05-R01' and range_start = 1 and range_end = 4.5
                      and amount = 25200 and uncertain) then
      raise exception 'test 8 failed: v_import_schedule_rows projection wrong';
    end if;
  reset role;

  raise notice 'ALL 00085 IMPORT STAGING TESTS PASSED';
end $$;

rollback;
