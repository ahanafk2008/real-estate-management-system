-- 00086_hash_gate_test.sql (DRAFT — REVIEW ONLY)
-- Deterministic payload hash + approval gate + invalidation (00086).
-- Suite pattern: superuser, one rolled-back transaction.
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
  v_h1 text; v_h2 text; v_res jsonb; v_batch uuid;
begin
  -- Arrange: ADMIN-scope batch with one customer record.
  set role authenticated;
    set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
    insert into public.import_batches (batch_id, source_filename, source_sha256, source_pages, owner_id)
      values ('gate-batch', 'scan.pdf', 'aa11', 15, '11111111-1111-1111-1111-111111111111');
    perform public.stage_import_record('gate-batch', 'PDF-P03-BMR105-CUST', 'CUSTOMER',
      array[3], jsonb_build_object('full_name', 'মো: রমজান আলী', 'father_name', 'স্বামী: মৃত আব্দুল জলিল'),
      jsonb_build_object('raw', 'মোঃ রমজান আলী'), array[]::text[], false, null, null, v_admin);

    -- 1. DETERMINISM: hash stable across two computations and two sessions.
    v_h1 := public.import_batch_payload_hash('gate-batch');
  reset role;
  v_h2 := public.import_batch_payload_hash('gate-batch');
  if v_h1 is null or v_h1 <> v_h2 or v_h1 !~ '^[0-9a-f]{64}$' then
    raise exception 'test 1 failed: hash not deterministic (% vs %)', v_h1, v_h2;
  end if;

  -- 2. SENSITIVITY: one character anywhere changes the hash.
  update public.import_records set payload = payload || '{"k":1}'::jsonb
   where batch_id = 'gate-batch';
  v_h2 := public.import_batch_payload_hash('gate-batch');
  if v_h2 = v_h1 then
    raise exception 'test 2 failed: payload change did not change the hash';
  end if;
  update public.import_records set payload = payload - 'k' where batch_id = 'gate-batch';
  if public.import_batch_payload_hash('gate-batch') <> v_h1 then
    raise exception 'test 2b failed: reverting the payload did not restore the hash';
  end if;

  -- 3. GATE: apply refused before approval (DRAFT state).
  begin
    perform public.apply_import_batch('gate-batch', v_admin);
    raise exception 'test 3 failed: apply accepted a DRAFT batch';
  exception when others then
    if position('only an APPROVED batch' in sqlerrm) = 0 then
      raise exception 'test 3 failed with unexpected error: %', sqlerrm;
    end if;
  end;

  -- 4. Approve requires DRY_RUN_OK.
  set role authenticated;
    set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
    begin
      perform public.approve_import_batch('gate-batch', v_h1, v_admin);
      raise exception 'test 4 failed: approve accepted a non-validated batch';
    exception when others then
      if position('DRY_RUN_OK' in sqlerrm) = 0 then
        raise exception 'test 4 failed with unexpected error: %', sqlerrm;
      end if;
    end;

    -- Validate (zero blocking errors for this single customer record), then
    -- approve with a MISMATCHED hash — refused; with the TRUE hash — accepted.
    v_res := public.preview_import_batch('gate-batch', v_admin);
    begin
      perform public.approve_import_batch('gate-batch', repeat('0', 64), v_admin);
      raise exception 'test 4b failed: approve accepted a wrong hash echo';
    exception when others then
      if position('mismatch' in sqlerrm) = 0 then
        raise exception 'test 4b failed with unexpected error: %', sqlerrm;
      end if;
    end;
    perform public.approve_import_batch('gate-batch', v_res ->> 'hash', v_admin);
    if (select approved_payload_hash from public.import_batches where batch_id = 'gate-batch')
       is distinct from (v_res ->> 'hash') then
      raise exception 'test 4c failed: approved hash not stored';
    end if;

    -- 5. INVALIDATION: simulate a post-approval payload change through the
    --    only possible channel (trusted infra = the test superuser), then
    --    verify apply refuses with the stale-approval error.
  reset role;
  update public.import_records set payload = payload || '{"tampered":true}'::jsonb
   where batch_id = 'gate-batch';
  begin
    perform public.apply_import_batch('gate-batch', v_admin);
    raise exception 'test 5 failed: apply accepted a stale approval';
  exception when others then
    if position('stale approval' in sqlerrm) = 0 then
      raise exception 'test 5 failed with unexpected error: %', sqlerrm;
    end if;
  end;
  if (select status from public.import_batches where batch_id = 'gate-batch') <> 'APPROVED' then
    raise exception 'test 5b failed: refused apply changed the batch state';
  end if;
  if not exists (select 1 from public.audit_logs
                  where action = 'IMPORT_APPROVE' and new_values ->> 'payload_hash' = (v_res ->> 'hash')) then
    raise exception 'test 5c failed: approval audit row missing/mismatched';
  end if;

  -- 6. Clean path: restore the approved state, apply succeeds idempotently.
  update public.import_records set payload = payload - 'tampered' where batch_id = 'gate-batch';
  perform public.apply_import_batch('gate-batch', v_admin);
  if (select status from public.import_batches where batch_id = 'gate-batch') <> 'IMPORTED' then
    raise exception 'test 6 failed: apply did not reach IMPORTED';
  end if;
  if (select count(*) from public.customers where full_name = 'মো: রমজান আলী') <> 1 then
    raise exception 'test 6b failed: customer not created exactly once';
  end if;
  perform public.apply_import_batch('gate-batch', v_admin); -- idempotent replay must not duplicate
  if (select count(*) from public.customers where full_name = 'মো: রমজান আলী') <> 1 then
    raise exception 'test 6c failed: replay duplicated the record';
  end if;

  -- 7. STAFF refused at the gate.
  set role authenticated;
    set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
    begin
      perform public.approve_import_batch('gate-batch', v_h1, v_staff);
      raise exception 'test 7 failed: staff approved a batch';
    exception when others then
      if position('require_admin' in sqlerrm) = 0 and position('ADMIN' in sqlerrm) = 0 then
        raise exception 'test 7 failed with unexpected error: %', sqlerrm;
      end if;
    end;
  reset role;

  raise notice 'ALL 00086 HASH GATE TESTS PASSED';
end $$;

rollback;
