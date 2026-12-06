-- 00085_import_staging_test.sql
-- Staging schema: idempotency, state machine, ADMIN-only enforcement, audit,
-- dry-run purity, typed schedule projection. Suite pattern: superuser, one
-- rolled-back transaction.
--
--   psql -v ON_ERROR_STOP=1 -f 00085_import_staging_test.sql

\set ON_ERROR_STOP on
\pset pager off
\c postgres

begin;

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
  v_batch uuid; v_rec uuid; v_res jsonb;
  v_before_customers bigint; v_before_projects bigint; v_before_properties bigint;
  v_before_bmrs bigint; v_before_installments bigint; v_before_payments bigint;
  v_before_allocations bigint;
  v_failed boolean; v_err text;
begin
  -- ----------------------------------------------------------------------
  -- A. Batch creation is ADMIN-only and RPC-only.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.create_import_batch('TEST-85-STAFF', 'scan.pdf', repeat('a', 64), 15, '{}'::jsonb, v_staff);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('does not have ADMIN role' in coalesce(v_err, '')) = 0 then
    raise exception 'test A1 failed: STAFF created a batch (%)', coalesce(v_err, 'no error');
  end if;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    insert into public.import_batches (batch_id, source_filename, source_sha256, source_pages, owner_id)
    values ('TEST-85-DIRECT', 'scan.pdf', repeat('a', 64), 15, v_admin);
  exception when insufficient_privilege then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed then
    raise exception 'test A2 failed: direct import_batches insert was accepted';
  end if;

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_batch := public.create_import_batch('TEST-85-A', 'scan.pdf', repeat('a', 64), 15, '{}'::jsonb, v_admin);
  reset role;
  if v_batch is null then
    raise exception 'test A3 failed: create_import_batch returned null';
  end if;

  -- ----------------------------------------------------------------------
  -- B. Idempotent staging; re-stage updates in place; business text exact.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_rec := public.stage_import_record(
    'TEST-85-A', 'PDF-P03-BMR105-CUST', 'CUSTOMER', array[3],
    jsonb_build_object('full_name', 'মো: রমজান আলী', 'father_name', 'স্বামী: মৃত আব্দুল জলিল', 'address', 'গ্রাম: রামপুর'),
    jsonb_build_object('full_name_raw', 'মোঃ রমজান আলী'), array['flag_example']::text[], false, null, 'P03-ROW-1', v_admin);
  perform public.stage_import_record(
    'TEST-85-A', 'PDF-P03-BMR105-CUST', 'CUSTOMER', array[3],
    jsonb_build_object('full_name', 'মো: রমজান আলী', 'father_name', 'স্বামী: মৃত আব্দুল জলিল', 'address', 'গ্রাম: রামপুর, ডাকাতিয়া'),
    '{}'::jsonb, array[]::text[], false, null, 'P03-ROW-1', v_admin);
  perform public.stage_import_record(
    'TEST-85-A', 'PDF-P05-R01', 'SCHEDULE_ROW', array[5],
    jsonb_build_object('range_text', '01-04.5', 'range_start', 1, 'range_end', 4.5, 'amount', 25200,
                       'raw_text', '01-04.5  25,200'),
    '{}'::jsonb, array['fractional_installment']::text[], true, 'PDF-P03-BMR105', 'P05-ROW-1', v_admin);
  reset role;
  if (select count(*) from public.import_records where batch_id = 'TEST-85-A' and import_ref = 'PDF-P03-BMR105-CUST') <> 1 then
    raise exception 'test B1 failed: re-staging duplicated the record';
  end if;
  if (select payload ->> 'address' from public.import_records where id = v_rec) <> 'গ্রাম: রামপুর, ডাকাতিয়া' then
    raise exception 'test B2 failed: re-stage did not update payload in place';
  end if;
  if (select payload ->> 'full_name' from public.import_records where id = v_rec) <> 'মো: রমজান আলী' then
    raise exception 'test B3 failed: Bengali business text was altered';
  end if;

  -- ----------------------------------------------------------------------
  -- C. STAFF cannot stage, cannot write directly, cannot read other scopes.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.stage_import_record('TEST-85-A', 'STAFF-REC', 'CUSTOMER', array[4],
      '{}'::jsonb, '{}'::jsonb, array[]::text[], false, null, null, v_staff);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('does not have ADMIN role' in coalesce(v_err, '')) = 0 then
    raise exception 'test C1 failed: STAFF staged a record (%)', coalesce(v_err, 'no error');
  end if;
  v_failed := false; v_err := null;
  begin
    insert into public.import_records (batch_id, import_ref, entity_type, source_pages, payload, owner_id)
    values ('TEST-85-A', 'DIRECT', 'CUSTOMER', array[1], '{}'::jsonb, v_staff);
  exception when insufficient_privilege then v_failed := true; v_err := sqlerrm; end;
  if not v_failed then
    raise exception 'test C2 failed: STAFF direct insert accepted';
  end if;
  if exists (select 1 from public.import_records where id = v_rec) then
    raise exception 'test C3 failed: STAFF sees another owner''s staging rows';
  end if;
  reset role;

  -- ----------------------------------------------------------------------
  -- D. Bulk staging is all-or-nothing.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.create_import_batch('TEST-85-BULK', 'scan.pdf', repeat('b', 64), 15, '{}'::jsonb, v_admin);
  v_failed := false; v_err := null;
  begin
    perform public.stage_import_batch('TEST-85-BULK', jsonb_build_array(
      jsonb_build_object('import_ref', 'OK-1', 'entity_type', 'CUSTOMER', 'source_pages', jsonb_build_array(1),
                         'payload', jsonb_build_object('full_name', 'Bulk One')),
      jsonb_build_object('import_ref', '', 'entity_type', 'CUSTOMER', 'source_pages', jsonb_build_array(2),
                         'payload', jsonb_build_object('full_name', 'Bulk Two'))), v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or (select count(*) from public.import_records where batch_id = 'TEST-85-BULK') <> 0 then
    raise exception 'test D1 failed: bulk staging was not atomic (% rows)',
      (select count(*) from public.import_records where batch_id = 'TEST-85-BULK');
  end if;

  -- ----------------------------------------------------------------------
  -- E. Dry-run purity + PASSED run + audit + hash.
  -- ----------------------------------------------------------------------
  select count(*) into v_before_customers from public.customers;
  select count(*) into v_before_projects from public.projects;
  select count(*) into v_before_properties from public.properties;
  select count(*) into v_before_bmrs from public.bmr_accounts;
  select count(*) into v_before_installments from public.installments;
  select count(*) into v_before_payments from public.payments;
  select count(*) into v_before_allocations from public.payment_allocations;

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_res := public.preview_import_batch('TEST-85-A', v_admin);
  reset role;

  if (select count(*) from public.customers) <> v_before_customers
  or (select count(*) from public.projects) <> v_before_projects
  or (select count(*) from public.properties) <> v_before_properties
  or (select count(*) from public.bmr_accounts) <> v_before_bmrs
  or (select count(*) from public.installments) <> v_before_installments
  or (select count(*) from public.payments) <> v_before_payments
  or (select count(*) from public.payment_allocations) <> v_before_allocations then
    raise exception 'test E1 failed: dry run wrote business rows';
  end if;
  if (select status from public.import_batches where batch_id = 'TEST-85-A') <> 'DRY_RUN_OK' then
    raise exception 'test E2 failed: batch did not reach DRY_RUN_OK (%)',
      (select status from public.import_batches where batch_id = 'TEST-85-A');
  end if;
  if not exists (select 1 from public.import_runs
                  where batch_id = 'TEST-85-A' and mode = 'DRY_RUN' and status = 'PASSED')
  or not exists (select 1 from public.audit_logs
                  where action = 'IMPORT_DRY_RUN' and entity_type = 'import_batches') then
    raise exception 'test E3 failed: run/audit trail missing';
  end if;
  if (v_res ->> 'hash') !~ '^[0-9a-f]{64}$' or (v_res ->> 'blocking_errors') <> '{}' then
    raise exception 'test E4 failed: dry-run result shape wrong: %', v_res;
  end if;
  if (select status from public.import_records where id = v_rec) <> 'VALIDATED' then
    raise exception 'test E5 failed: customer record not VALIDATED';
  end if;

  -- Re-staging after validation is refused (payload frozen).
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.stage_import_record('TEST-85-A', 'PDF-P03-BMR105-CUST', 'CUSTOMER', array[3],
      jsonb_build_object('full_name', 'পরিবর্তিত'), '{}'::jsonb, array[]::text[], false, null, null, v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('only DRAFT batches may be staged' in coalesce(v_err, '')) = 0 then
    raise exception 'test E6 failed: stage after preview not refused (%)', coalesce(v_err, 'no error');
  end if;

  -- ----------------------------------------------------------------------
  -- F. Typed schedule projection (fractional range, amount, uncertain, flags).
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  if not exists (select 1 from public.v_import_schedule_rows
                  where batch_id = 'TEST-85-A' and import_ref = 'PDF-P05-R01'
                    and bmr_import_ref = 'PDF-P03-BMR105'
                    and range_start = 1 and range_end = 4.5 and amount = 25200
                    and range_text = '01-04.5' and uncertain
                    and 'fractional_installment' = any(flags)) then
    raise exception 'test F1 failed: v_import_schedule_rows projection wrong';
  end if;
  reset role;

  -- ----------------------------------------------------------------------
  -- G. Blocking gates: HELD flag and duplicate BMR key return the batch to
  --    DRAFT with ERROR records and a FAILED run; still no business writes.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.create_import_batch('TEST-85-GATE-FLAG', 'scan.pdf', repeat('c', 64), 15, '{}'::jsonb, v_admin);
  perform public.stage_import_record('TEST-85-GATE-FLAG', 'C-FLAG', 'CUSTOMER', array[1],
    jsonb_build_object('full_name', 'Gated Customer'), '{}'::jsonb, array[]::text[], false, null, null, v_admin);
  perform public.stage_import_record('TEST-85-GATE-FLAG', 'B-FLAG', 'BMR_HEADER', array[1],
    jsonb_build_object('bmr_number', '99/FLAG', 'customer_ref', 'C-FLAG', 'project_ref', 'P-FLAG'),
    '{}'::jsonb, array['HELD_BMR_101']::text[], false, null, null, v_admin);
  v_res := public.preview_import_batch('TEST-85-GATE-FLAG', v_admin);
  reset role;
  if (select status from public.import_batches where batch_id = 'TEST-85-GATE-FLAG') <> 'DRAFT'
  or (select status from public.import_records where batch_id = 'TEST-85-GATE-FLAG' and import_ref = 'B-FLAG') <> 'ERROR'
  or (v_res -> 'blocking_errors' ->> 'B-FLAG') is null
  or not exists (select 1 from public.import_runs where batch_id = 'TEST-85-GATE-FLAG' and mode = 'DRY_RUN' and status = 'FAILED') then
    raise exception 'test G1 failed: HELD flag did not block the batch';
  end if;

  -- Duplicate BMR key against seed BMR 100 (owner = seed admin).
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  perform public.create_import_batch('TEST-85-GATE-DUP', 'scan.pdf', repeat('d', 64), 15, '{}'::jsonb, '00000000-0000-0000-0000-000000000001');
  perform public.stage_import_record('TEST-85-GATE-DUP', 'C-DUP', 'CUSTOMER', array[1],
    jsonb_build_object('full_name', 'Duplicate Key Customer'), '{}'::jsonb, array[]::text[], false, null, null, '00000000-0000-0000-0000-000000000001');
  perform public.stage_import_record('TEST-85-GATE-DUP', 'P-DUP', 'PROJECT', array[1],
    jsonb_build_object('name', 'Duplicate Key Project'), '{}'::jsonb, array[]::text[], false, null, null, '00000000-0000-0000-0000-000000000001');
  perform public.stage_import_record('TEST-85-GATE-DUP', 'B-DUP', 'BMR_HEADER', array[1],
    jsonb_build_object('bmr_number', '100', 'customer_ref', 'C-DUP', 'project_ref', 'P-DUP'),
    '{}'::jsonb, array[]::text[], false, null, null, '00000000-0000-0000-0000-000000000001');
  v_res := public.preview_import_batch('TEST-85-GATE-DUP', '00000000-0000-0000-0000-000000000001');
  reset role;
  if (select status from public.import_records where batch_id = 'TEST-85-GATE-DUP' and import_ref = 'B-DUP') <> 'ERROR'
  or position('duplicate key' in coalesce(v_res -> 'blocking_errors' ->> 'B-DUP', '')) = 0 then
    raise exception 'test G2 failed: duplicate BMR number not blocked (%)', v_res;
  end if;

  -- ----------------------------------------------------------------------
  -- H. Empty batch is a blocking error.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.create_import_batch('TEST-85-EMPTY', 'scan.pdf', repeat('e', 64), 15, '{}'::jsonb, v_admin);
  v_res := public.preview_import_batch('TEST-85-EMPTY', v_admin);
  reset role;
  if (select status from public.import_batches where batch_id = 'TEST-85-EMPTY') <> 'DRAFT'
  or (v_res -> 'blocking_errors' ->> '(batch)') is null then
    raise exception 'test H1 failed: empty batch not blocked';
  end if;

  raise notice 'ALL 00085 IMPORT STAGING TESTS PASSED';
end $$;

rollback;
