-- 00086_hash_gate_test.sql
-- Deterministic payload hash + approval gate + apply/rollback (00086).
-- Suite pattern: superuser, one rolled-back transaction.
--
--   psql -v ON_ERROR_STOP=1 -f 00086_hash_gate_test.sql

\set ON_ERROR_STOP on
\pset pager off
\c postgres

begin;

insert into auth.users (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'gate-admin@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Gate Admin"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'gate-staff@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Gate Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '')
on conflict (id) do nothing;

update public.profiles set role = 'STAFF' where id = '22222222-2222-2222-2222-222222222222';

do $$
declare
  v_admin uuid := '11111111-1111-1111-1111-111111111111';
  v_staff uuid := '22222222-2222-2222-2222-222222222222';
  v_h1 text; v_h2 text; v_res jsonb;
  v_customer uuid; v_project uuid; v_property uuid; v_bmr uuid; v_booking uuid;
  v_batch_b uuid; v_batch_c uuid; v_out_project uuid; v_out_bmr uuid;
  v_cust_b uuid; v_failed boolean; v_err text; v_count int;
begin
  -- ======================================================================
  -- A. Batch A: full business fixture (customer, project, plot with NULL
  --    price, legacy BMR, booking, schedule row).
  -- ======================================================================
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.create_import_batch('TEST-86-A', 'CamScanner 10-27-2026 00.12.pdf', repeat('a', 64), 15, '{}'::jsonb, v_admin);

  perform public.stage_import_record('TEST-86-A', 'C1', 'CUSTOMER', array[2],
    jsonb_build_object('full_name', 'মো: রহিম উদ্দিন', 'father_name', 'মৃত আব্দুল হক',
                       'address', 'গ্রাম: রামপুর, ডাকাতিয়া', 'phone', '01711111111'),
    jsonb_build_object('raw_text', 'মোঃ রহিম উদ্দিন'), array[]::text[], false, null, 'P02-1', v_admin);
  perform public.stage_import_record('TEST-86-A', 'P1', 'PROJECT', array[1],
    jsonb_build_object('name', 'ইমপোর্ট টেস্ট প্রজেক্ট ৮৬', 'location', 'ঢাকা'),
    '{}'::jsonb, array[]::text[], false, null, 'P01-1', v_admin);
  perform public.stage_import_record('TEST-86-A', 'PL1', 'PROPERTY', array[1],
    jsonb_build_object('project_ref', 'P1', 'plot_number', 'এ/৮৬', 'size', '5', 'size_unit', 'কাঠা'),
    '{}'::jsonb, array[]::text[], false, null, 'P01-2', v_admin);
  perform public.stage_import_record('TEST-86-A', 'B1', 'BMR_HEADER', array[3],
    jsonb_build_object('customer_ref', 'C1', 'project_ref', 'P1',
                       'bmr_number', 'LEG-86/1', 'bmr_date_iso', '2004-06-15'),
    '{}'::jsonb, array[]::text[], false, null, 'P03-1', v_admin);
  perform public.stage_import_record('TEST-86-A', 'BK1', 'BOOKING', array[3],
    jsonb_build_object('bmr_ref', 'B1', 'property_ref', 'PL1',
                       'booking_date_iso', '2004-06-15', 'booking_amount', 15000),
    '{}'::jsonb, array[]::text[], false, 'B1', 'P03-2', v_admin);
  perform public.stage_import_record('TEST-86-A', 'S1', 'SCHEDULE_ROW', array[5],
    jsonb_build_object('range_text', '01-04.5', 'range_start', 1, 'range_end', 4.5,
                       'amount', 25200, 'method_raw', 'CASH', 'date_iso', '2004-06-16'),
    '{}'::jsonb, array['fractional_installment']::text[], true, 'B1', 'P05-1', v_admin);
  reset role;

  -- ----------------------------------------------------------------------
  -- E1. Hash determinism across computations and session roles; sha256 hex.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_h1 := public.import_batch_payload_hash('TEST-86-A');
  reset role;
  v_h2 := public.import_batch_payload_hash('TEST-86-A');
  if v_h1 is null or v_h1 <> v_h2 or v_h1 !~ '^[0-9a-f]{64}$' then
    raise exception 'test E1 failed: hash not deterministic (% vs %)', v_h1, v_h2;
  end if;

  -- ----------------------------------------------------------------------
  -- E2. One-character payload change changes the hash; revert restores it.
  -- ----------------------------------------------------------------------
  update public.import_records
     set payload = payload || '{"k": 1}'::jsonb
   where batch_id = 'TEST-86-A' and import_ref = 'C1';
  v_h2 := public.import_batch_payload_hash('TEST-86-A');
  if v_h2 = v_h1 then
    raise exception 'test E2 failed: payload change did not change the hash';
  end if;
  update public.import_records
     set payload = payload - 'k'
   where batch_id = 'TEST-86-A' and import_ref = 'C1';
  if public.import_batch_payload_hash('TEST-86-A') <> v_h1 then
    raise exception 'test E2b failed: reverting the payload did not restore the hash';
  end if;

  -- ----------------------------------------------------------------------
  -- E3. Apply refused while DRAFT; approve refused before DRY_RUN_OK.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.apply_import_batch('TEST-86-A', v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('only an APPROVED batch' in coalesce(v_err, '')) = 0 then
    raise exception 'test E3a failed: apply accepted a DRAFT batch (%)', coalesce(v_err, 'no error');
  end if;
  v_failed := false; v_err := null;
  begin
    perform public.approve_import_batch('TEST-86-A', v_h1, v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('DRY_RUN_OK' in coalesce(v_err, '')) = 0 then
    raise exception 'test E3b failed: approve accepted a non-validated batch (%)', coalesce(v_err, 'no error');
  end if;

  -- ----------------------------------------------------------------------
  -- E4. Preview -> DRY_RUN_OK; staff denied; wrong hash refused; true hash
  --     stored with approver/time; approval audited.
  -- ----------------------------------------------------------------------
  v_res := public.preview_import_batch('TEST-86-A', v_admin);
  reset role;
  if (select status from public.import_batches where batch_id = 'TEST-86-A') <> 'DRY_RUN_OK'
  or (v_res ->> 'hash') <> v_h1
  or (v_res -> 'blocking_errors') <> '{}'::jsonb then
    raise exception 'test E4a failed: preview did not reach DRY_RUN_OK cleanly: %', v_res;
  end if;
  if exists (select 1 from public.import_records where batch_id = 'TEST-86-A' and status <> 'VALIDATED') then
    raise exception 'test E4b failed: not every record is VALIDATED';
  end if;

  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.approve_import_batch('TEST-86-A', v_res ->> 'hash', v_staff);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('does not have ADMIN role' in coalesce(v_err, '')) = 0 then
    raise exception 'test E4c failed: STAFF approval not refused (%)', coalesce(v_err, 'no error');
  end if;

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.approve_import_batch('TEST-86-A', repeat('0', 64), v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('does not match the current payload' in coalesce(v_err, '')) = 0 then
    raise exception 'test E4d failed: wrong hash echo accepted (%)', coalesce(v_err, 'no error');
  end if;
  perform public.approve_import_batch('TEST-86-A', v_res ->> 'hash', v_admin);
  reset role;
  if (select status from public.import_batches where batch_id = 'TEST-86-A') <> 'APPROVED'
  or (select approved_by from public.import_batches where batch_id = 'TEST-86-A') <> v_admin
  or (select approved_at from public.import_batches where batch_id = 'TEST-86-A') is null
  or (select approved_payload_hash from public.import_batches where batch_id = 'TEST-86-A') <> (v_res ->> 'hash') then
    raise exception 'test E4e failed: approval metadata not stored';
  end if;
  if not exists (select 1 from public.audit_logs
                  where action = 'IMPORT_APPROVE'
                    and new_values ->> 'payload_hash' = (v_res ->> 'hash')) then
    raise exception 'test E4f failed: approval audit missing';
  end if;

  -- Stage after approval is refused (payload frozen).
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.stage_import_record('TEST-86-A', 'C1', 'CUSTOMER', array[2],
      jsonb_build_object('full_name', 'পরিবর্তিত নাম'), '{}'::jsonb, array[]::text[], false, null, null, v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('only DRAFT batches may be staged' in coalesce(v_err, '')) = 0 then
    raise exception 'test E4g failed: stage after approval not refused (%)', coalesce(v_err, 'no error');
  end if;

  -- ----------------------------------------------------------------------
  -- E5. Stale approval: post-approval payload change (trusted-infra channel)
  --     -> apply refuses, state unchanged, no business rows and no apply
  --     audit. NOTE: no refusal audit can survive an aborted RPC transaction
  --     (see final/G1 report); successful gates are audited.
  -- ----------------------------------------------------------------------
  update public.import_records
     set payload = payload || '{"tampered": true}'::jsonb
   where batch_id = 'TEST-86-A' and import_ref = 'C1';

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.apply_import_batch('TEST-86-A', v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('stale approval' in coalesce(v_err, '')) = 0 then
    raise exception 'test E5a failed: stale approval applied (%)', coalesce(v_err, 'no error');
  end if;
  if (select status from public.import_batches where batch_id = 'TEST-86-A') <> 'APPROVED' then
    raise exception 'test E5b failed: refused apply changed the batch state';
  end if;
  if exists (select 1 from public.audit_logs where action = 'IMPORT_APPLY') then
    raise exception 'test E5c failed: failed apply wrote an audit row';
  end if;
  if exists (select 1 from public.customers where full_name = 'মো: রহিম উদ্দিন') then
    raise exception 'test E5d failed: failed apply wrote a customer';
  end if;

  update public.import_records
     set payload = payload - 'tampered'
   where batch_id = 'TEST-86-A' and import_ref = 'C1';

  -- ----------------------------------------------------------------------
  -- E6. Clean apply, exactly-once, schedule row not applied, replay safe.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.apply_import_batch('TEST-86-A', v_admin);
  reset role;
  if (select status from public.import_batches where batch_id = 'TEST-86-A') <> 'IMPORTED' then
    raise exception 'test E6a failed: batch not IMPORTED';
  end if;
  select count(*) into v_count from public.customers where full_name = 'মো: রহিম উদ্দিন';
  if v_count <> 1 then
    raise exception 'test E6b failed: customer created % times', v_count;
  end if;

  select id into v_customer from public.customers where full_name = 'মো: রহিম উদ্দিন';
  if (select count(*) from public.customer_phone_numbers where customer_id = v_customer and is_primary) <> 1 then
    raise exception 'test E6c failed: primary phone row missing';
  end if;
  select id into v_project from public.projects where name = 'ইমপোর্ট টেস্ট প্রজেক্ট ৮৬';
  select id into v_property from public.properties where project_id = v_project and plot_number = 'এ/৮৬';
  if v_property is null or (select price from public.properties where id = v_property) is not null then
    raise exception 'test E6d failed: property missing or price not NULL';
  end if;
  select id into v_bmr from public.bmr_accounts where bmr_number = 'LEG-86/1';
  if not found or v_bmr is null then
    raise exception 'test E6e failed: legacy BMR missing';
  end if;
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr and schedule_source = 'LEGACY_PENDING'
                    and installment_count is null and installment_amount is null
                    and generated_at = timestamptz '2004-06-15 00:00:00+00') then
    raise exception 'test E6f failed: imported BMR header shape wrong';
  end if;
  select id into v_booking from public.bmr_properties where bmr_id = v_bmr and property_id = v_property;
  if v_booking is null or (select booking_money_amount from public.bmr_properties where id = v_booking) <> 15000.00 then
    raise exception 'test E6g failed: booking link wrong';
  end if;
  if (select status from public.properties where id = v_property) <> 'BOOKED' then
    raise exception 'test E6h failed: property not BOOKED';
  end if;
  if (select status from public.import_records where batch_id = 'TEST-86-A' and import_ref = 'S1') <> 'APPROVED' then
    raise exception 'test E6i failed: schedule row was applied instead of staying APPROVED';
  end if;
  if (select count(*) from public.import_records
       where batch_id = 'TEST-86-A' and entity_type <> 'SCHEDULE_ROW' and status = 'IMPORTED') <> 5 then
    raise exception 'test E6j failed: business records not all IMPORTED';
  end if;

  -- Replay: no duplicates, already-created rows skipped. started_at is now()
  -- (transaction time), so every run shares one timestamp: identify the replay
  -- run by its summary, not by ORDER BY started_at.
  select count(*) into v_count from public.import_runs
   where batch_id = 'TEST-86-A' and mode = 'APPLY';
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.apply_import_batch('TEST-86-A', v_admin);
  reset role;
  if (select count(*) from public.customers where full_name = 'মো: রহিম উদ্দিন') <> 1
  or (select count(*) from public.projects where name = 'ইমপোর্ট টেস্ট প্রজেক্ট ৮৬') <> 1
  or (select count(*) from public.bmr_accounts where bmr_number = 'LEG-86/1') <> 1 then
    raise exception 'test E6k failed: replay duplicated rows';
  end if;
  if (select count(*) from public.import_runs
       where batch_id = 'TEST-86-A' and mode = 'APPLY') <> v_count + 1
  or not exists (select 1 from public.import_runs
                  where batch_id = 'TEST-86-A' and mode = 'APPLY' and status = 'PASSED'
                    and summary ->> 'applied_this_run' = '0'
                    and summary ->> 'imported_total' = '5') then
    raise exception 'test E6l failed: replay did not skip already-created rows';
  end if;

  -- ----------------------------------------------------------------------
  -- E7. STAFF apply/rollback denied on a valid batch.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.apply_import_batch('TEST-86-A', v_staff);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('does not have ADMIN role' in coalesce(v_err, '')) = 0 then
    raise exception 'test E7a failed: STAFF apply not refused (%)', coalesce(v_err, 'no error');
  end if;
  v_failed := false; v_err := null;
  begin
    perform public.rollback_import_batch('TEST-86-A', v_staff);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('does not have ADMIN role' in coalesce(v_err, '')) = 0 then
    raise exception 'test E7b failed: STAFF rollback not refused (%)', coalesce(v_err, 'no error');
  end if;

  -- ----------------------------------------------------------------------
  -- D8. Successful rollback: soft states, schedule SKIPPED, batch
  --     ROLLED_BACK, audit; re-apply refused.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.rollback_import_batch('TEST-86-A', v_admin);
  reset role;
  if (select status from public.import_batches where batch_id = 'TEST-86-A') <> 'ROLLED_BACK' then
    raise exception 'test D8a failed: batch not ROLLED_BACK';
  end if;
  if (select deleted_at from public.customers where id = v_customer) is null
  or (select deleted_at from public.projects where id = v_project) is null
  or (select deleted_at from public.properties where id = v_property) is null
  or (select status from public.bmr_accounts where id = v_bmr) <> 'CANCELLED'
  or (select status from public.bmr_properties where id = v_booking) <> 'CANCELLED' then
    raise exception 'test D8b failed: created rows not soft-cancelled/deleted';
  end if;
  if (select count(*) from public.customer_phone_numbers where customer_id = v_customer) <> 0 then
    raise exception 'test D8c failed: import-owned phone rows not removed';
  end if;
  if (select status from public.import_records where batch_id = 'TEST-86-A' and import_ref = 'S1') <> 'SKIPPED'
  or (select count(*) from public.import_records where batch_id = 'TEST-86-A' and status = 'REJECTED') <> 5 then
    raise exception 'test D8d failed: record workflow states wrong';
  end if;
  if not exists (select 1 from public.audit_logs where action = 'IMPORT_ROLLBACK') then
    raise exception 'test D8e failed: rollback audit missing';
  end if;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.apply_import_batch('TEST-86-A', v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('only an APPROVED batch' in coalesce(v_err, '')) = 0 then
    raise exception 'test D8f failed: rolled-back batch re-applied (%)', coalesce(v_err, 'no error');
  end if;

  -- ----------------------------------------------------------------------
  -- D7. Atomicity + retry: collision after approval rolls back the customer
  --     created earlier in the same apply; after clearing it, retry succeeds.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.create_import_batch('TEST-86-C', 'scan.pdf', repeat('c', 64), 15, '{}'::jsonb, v_admin);
  perform public.stage_import_record('TEST-86-C', 'C1', 'CUSTOMER', array[1],
    jsonb_build_object('full_name', 'পরমাণু গ্রাহক ৮৬'), '{}'::jsonb, array[]::text[], false, null, null, v_admin);
  perform public.stage_import_record('TEST-86-C', 'P1', 'PROJECT', array[1],
    jsonb_build_object('name', 'পরমাণু প্রজেক্ট ৮৬'), '{}'::jsonb, array[]::text[], false, null, null, v_admin);
  v_res := public.preview_import_batch('TEST-86-C', v_admin);
  perform public.approve_import_batch('TEST-86-C', v_res ->> 'hash', v_admin);
  reset role;

  insert into public.projects (name, owner_id) values ('পরমাণু প্রজেক্ট ৮৬', v_admin);

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.apply_import_batch('TEST-86-C', v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('already exists' in coalesce(v_err, '')) = 0 then
    raise exception 'test D7a failed: project collision did not abort apply (%)', coalesce(v_err, 'no error');
  end if;
  if (select status from public.import_batches where batch_id = 'TEST-86-C') <> 'APPROVED'
  or exists (select 1 from public.customers where full_name = 'পরমাণু গ্রাহক ৮৬') then
    raise exception 'test D7b failed: failed apply was not atomic / retry-safe';
  end if;
  update public.projects set deleted_at = now() where name = 'পরমাণু প্রজেক্ট ৮৬';

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.apply_import_batch('TEST-86-C', v_admin);
  reset role;
  if (select status from public.import_batches where batch_id = 'TEST-86-C') <> 'IMPORTED'
  or (select count(*) from public.customers where full_name = 'পরমাণু গ্রাহক ৮৬') <> 1 then
    raise exception 'test D7c failed: retry after clearing collision did not succeed once';
  end if;

  -- ----------------------------------------------------------------------
  -- D8-refusal. Rollback refuses after downstream activity (a BMR outside
  --     the batch uses a customer created by the batch).
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.create_import_batch('TEST-86-B', 'scan.pdf', repeat('b', 64), 15, '{}'::jsonb, v_admin);
  perform public.stage_import_record('TEST-86-B', 'C1', 'CUSTOMER', array[1],
    jsonb_build_object('full_name', 'ডাউনস্ট্রিম গ্রাহক ৮৬'), '{}'::jsonb, array[]::text[], false, null, null, v_admin);
  v_res := public.preview_import_batch('TEST-86-B', v_admin);
  perform public.approve_import_batch('TEST-86-B', v_res ->> 'hash', v_admin);
  perform public.apply_import_batch('TEST-86-B', v_admin);
  reset role;
  select id into v_cust_b from public.customers where full_name = 'ডাউনস্ট্রিম গ্রাহক ৮৬';

  insert into public.projects (name, owner_id) values ('ডাউনস্ট্রিম প্রজেক্ট ৮৬', v_admin) returning id into v_out_project;
  insert into public.bmr_accounts (project_id, customer_id, bmr_number, owner_id,
    schedule_source, installment_count, installment_amount)
  values (v_out_project, v_cust_b, 'OUTSIDE-86', v_admin, 'GENERATED', 50, 1000.00)
  returning id into v_out_bmr;

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.rollback_import_batch('TEST-86-B', v_admin);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('downstream activity' in coalesce(v_err, '')) = 0 then
    raise exception 'test D8g failed: rollback ignored downstream activity (%)', coalesce(v_err, 'no error');
  end if;
  if (select status from public.import_batches where batch_id = 'TEST-86-B') <> 'IMPORTED'
  or (select deleted_at from public.customers where id = v_cust_b) is not null then
    raise exception 'test D8h failed: refused rollback changed state';
  end if;
  if not exists (select 1 from public.bmr_accounts where id = v_out_bmr and customer_id = v_cust_b) then
    raise exception 'test D8i failed: downstream fixture lost';
  end if;

  raise notice 'ALL 00086 HASH GATE TESTS PASSED';
end $$;

rollback;
