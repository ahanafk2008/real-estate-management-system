-- 00083_legacy_schedule_test.sql
-- LEGACY_PENDING header mode, R1/R2/R3/R4 (00083).
-- Runs as superuser in ONE rolled-back transaction (suite pattern).
--
--   psql -v ON_ERROR_STOP=1 -f 00083_legacy_schedule_test.sql

\set ON_ERROR_STOP on
\pset pager off
\c postgres

begin;

insert into auth.users (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'legacy-admin@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Legacy Admin"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'legacy-staff@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Legacy Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '')
on conflict (id) do nothing;

update public.profiles set role = 'STAFF' where id = '22222222-2222-2222-2222-222222222222';

do $$
declare
  v_actor uuid := '11111111-1111-1111-1111-111111111111';
  v_staff uuid := '22222222-2222-2222-2222-222222222222';
  v_proj uuid; v_cust uuid; v_bmr_g uuid; v_bmr_gen2 uuid; v_bmr_l uuid; v_prop uuid; v_bp uuid;
  v_payment uuid; v_failed boolean; v_err text;
begin
  -- Policies for the non-trusted direct-update probe (test 10b) are created
  -- before any bmr_accounts DML for the same pending-trigger reason as 00082.
  drop role if exists rems_schedule_probe;
  create role rems_schedule_probe nologin;
  grant usage on schema public to rems_schedule_probe;
  grant select, update on public.bmr_accounts to rems_schedule_probe;
  grant execute on function public.is_trusted_infra(oid) to rems_schedule_probe;
  create policy rems_schedule_probe_sel on public.bmr_accounts
    for select to rems_schedule_probe using (true);
  create policy rems_schedule_probe_upd on public.bmr_accounts
    for update to rems_schedule_probe using (true) with check (true);

  insert into public.projects (name, owner_id) values ('Sched Project', v_actor) returning id into v_proj;
  insert into public.customers (full_name, owner_id) values ('আব্দুল করিম', v_actor) returning id into v_cust;

  -- 1. Control: an ordinary GENERATED BMR is unchanged by 00083.
  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;
  v_bmr_g := public.create_bmr(v_cust, v_proj, 3000.00, v_actor);
  reset role;
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr_g and schedule_source = 'GENERATED'
                    and installment_count = 50 and installment_amount = 3000.00)
  or (select count(*) from public.installments where bmr_id = v_bmr_g) <> 50 then
    raise exception 'test 1 failed: GENERATED BMR changed by 00083';
  end if;

  -- 2. Legacy header: exact number, LEGACY_PENDING, NULL terms, date-only
  --    generated_at at UTC midnight, no installment rows.
  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;
  v_bmr_l := public.create_legacy_bmr_header(v_cust, v_proj, '315/1908', date '2004-06-15', v_actor);
  reset role;
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr_l and bmr_number = '315/1908'
                    and schedule_source = 'LEGACY_PENDING'
                    and installment_count is null and installment_amount is null
                    and generated_at = timestamptz '2004-06-15 00:00:00+00') then
    raise exception 'test 2 failed: legacy header not created as specified';
  end if;
  if exists (select 1 from public.installments where bmr_id = v_bmr_l) then
    raise exception 'test 2b failed: pending header generated installment rows';
  end if;

  -- 3. Audit + ownership history written.
  if not exists (select 1 from public.audit_logs
                  where entity_id = v_bmr_l and action = 'CREATE' and summary like '%schedule pending%')
  or not exists (select 1 from public.ownership_history where bmr_id = v_bmr_l and reason = 'initial') then
    raise exception 'test 3 failed: audit/ownership history missing for legacy header';
  end if;

  -- 4. R3: STAFF cannot create a legacy header (server-side require_admin).
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.create_legacy_bmr_header(v_cust, v_proj, 'STAFF-HEADER', current_date, v_staff);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('does not have ADMIN role' in coalesce(v_err, '')) = 0 then
    raise exception 'test 4 failed: STAFF legacy header was not refused by require_admin (%).', coalesce(v_err, 'no error');
  end if;
  if exists (select 1 from public.bmr_accounts where bmr_number = 'STAFF-HEADER') then
    raise exception 'test 4b failed: STAFF call created a header';
  end if;

  -- 5. generate_installments refuses the pending header; works on a fresh
  --    GENERATED header that has no rows yet.
  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.generate_installments(v_bmr_l, v_actor);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('legacy schedule is pending' in coalesce(v_err, '')) = 0 then
    raise exception 'test 5 failed: generate_installments pending refusal missing (%)', coalesce(v_err, 'no error');
  end if;
  insert into public.bmr_accounts (project_id, customer_id, bmr_number, owner_id,
    schedule_source, installment_count, installment_amount)
  values (v_proj, v_cust, 'GEN-NOSCHED', v_actor, 'GENERATED', 50, 1000.00)
  returning id into v_bmr_gen2;
  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;
  perform public.generate_installments(v_bmr_gen2, v_actor);
  reset role;
  if (select count(*) from public.installments where bmr_id = v_bmr_gen2) <> 50 then
    raise exception 'test 5b failed: generate_installments did not create 50 rows';
  end if;

  -- 6. link_plot_to_bmr + booking terms on the pending header; property BOOKED.
  insert into public.properties (project_id, plot_number, price, owner_id)
    values (v_proj, 'এ/412', null, v_actor) returning id into v_prop;
  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;
  v_bp := public.link_plot_to_bmr(v_bmr_l, v_prop, date '2004-06-15', 15000.00, v_actor);
  reset role;
  if not exists (select 1 from public.bmr_properties
                  where id = v_bp and bmr_id = v_bmr_l and booking_money_amount = 15000.00
                    and booking_money_received = 0)
  or not exists (select 1 from public.properties where id = v_prop and status = 'BOOKED') then
    raise exception 'test 6 failed: booking link on pending header incorrect';
  end if;

  -- 7. Ledger: schedule_source exposed; pending header shows booking-only
  --    payable (15,000), installments_payable 0, paid 0; control unchanged.
  if not exists (select 1 from public.v_bmr_ledger
                  where bmr_id = v_bmr_l and schedule_source = 'LEGACY_PENDING'
                    and booking_money_payable = 15000.00
                    and installments_payable = 0
                    and total_paid = 0
                    and remaining = 15000.00) then
    raise exception 'test 7 failed: pending header ledger numbers wrong';
  end if;
  if not exists (select 1 from public.v_bmr_ledger
                  where bmr_id = v_bmr_g and schedule_source = 'GENERATED'
                    and installments_payable = 50 * 3000.00) then
    raise exception 'test 7b failed: GENERATED control ledger changed';
  end if;

  -- 8. R1: RPCs that need a schedule must refuse the pending header.
  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;

  -- 8a. record_payment (booking/development/registration/installment all blocked).
  v_failed := false; v_err := null;
  begin
    perform public.record_payment(v_bmr_l, 100.00, current_date, 'CASH'::public.payment_method,
      jsonb_build_array(jsonb_build_object(
        'allocation_type', 'BOOKING', 'amount', 100, 'bmr_property_id', v_bp)), v_actor);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('historical schedule of this legacy BMR is pending' in coalesce(v_err, '')) = 0 then
    raise exception 'test 8a failed: record_payment pending refusal missing (%)', coalesce(v_err, 'no error');
  end if;

  -- 8b. correct_bmr_financials.
  v_failed := false; v_err := null;
  begin
    perform public.correct_bmr_financials(v_bmr_l, 15000, 0, 0, 0, 0, 0, 0, 0, 15000, 0, 'pending test', v_actor);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('legacy schedule is pending' in coalesce(v_err, '')) = 0 then
    raise exception 'test 8b failed: correct_bmr_financials pending refusal missing (%)', coalesce(v_err, 'no error');
  end if;

  -- 8c. edit_installment_schedule.
  v_failed := false; v_err := null;
  begin
    perform public.edit_installment_schedule(v_bmr_l, 1000.00, 'pending test', v_actor);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('legacy schedule is pending' in coalesce(v_err, '')) = 0 then
    raise exception 'test 8c failed: edit_installment_schedule pending refusal missing (%)', coalesce(v_err, 'no error');
  end if;

  -- 8d. early_settlement.
  v_failed := false; v_err := null;
  begin
    perform public.early_settlement(v_bmr_l, 100.00, current_date, 'CASH'::public.payment_method, v_actor, 'pending test');
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('legacy schedule is pending' in coalesce(v_err, '')) = 0 then
    raise exception 'test 8d failed: early_settlement pending refusal missing (%)', coalesce(v_err, 'no error');
  end if;

  -- 8e. create_land_registration.
  v_failed := false; v_err := null;
  begin
    perform public.create_land_registration('DEED-PENDING-1', current_date, v_bmr_l,
      'ক্রেতা', 'বিক্রেতা', 3, 'কাঠা', null,
      jsonb_build_array(jsonb_build_object(
        'bmr_property_id', v_bp, 'mouza', 'মৌজা', 'khatian', 'খতিয়ান', 'dag_number', 'দাগ')), v_actor);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('legacy schedule is pending' in coalesce(v_err, '')) = 0 then
    raise exception 'test 8e failed: create_land_registration pending refusal missing (%)', coalesce(v_err, 'no error');
  end if;
  reset role;

  -- 9. R2 database backstop: a direct allocation insert of ANY type is
  --    refused by trg_payment_allocations_legacy_guard. Create the payment
  --    row directly (trusted fixture), then attempt a BOOKING allocation.
  insert into public.payments (bmr_id, amount, payment_date, method, status, recorded_by)
    values (v_bmr_l, 100.00, current_date, 'CASH', 'ACTIVE', v_actor)
    returning id into v_payment;
  v_failed := false; v_err := null;
  begin
    insert into public.payment_allocations
      (payment_id, bmr_id, bmr_property_id, allocation_type, amount, created_by)
    values (v_payment, v_bmr_l, v_bp, 'BOOKING', 100.00, v_actor);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('pending legacy schedule' in coalesce(v_err, '')) = 0 then
    raise exception 'test 9 failed: allocation trigger did not block BOOKING (%)', coalesce(v_err, 'no error');
  end if;

  -- 10. schedule_source immutability. LEGACY_PENDING -> GENERATED is refused
  --     even for trusted infrastructure; direct authenticated writes are
  --     impossible. Only the promotion RPC may advance PENDING -> IMPORTED.
  v_failed := false; v_err := null;
  begin
    update public.bmr_accounts set schedule_source = 'GENERATED' where id = v_bmr_l;
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('schedule_source is immutable' in coalesce(v_err, '')) = 0 then
    raise exception 'test 10 failed: schedule_source regression accepted (%)', coalesce(v_err, 'no error');
  end if;

  -- 10b. A non-trusted role cannot change schedule_source directly.
  set local role rems_schedule_probe;
  v_failed := false; v_err := null;
  begin
    update public.bmr_accounts set schedule_source = 'LEGACY_IMPORTED' where id = v_bmr_l;
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('schedule_source is immutable' in coalesce(v_err, '')) = 0 then
    raise exception 'test 10b failed: non-trusted schedule_source update not refused (%)', coalesce(v_err, 'no error');
  end if;

  -- 11. R1 constraints: LEGACY cannot carry terms; GENERATED cannot be null.
  v_failed := false; v_err := null;
  begin
    update public.bmr_accounts set installment_amount = 100.00 where id = v_bmr_l;
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'test 11a failed: legacy header accepted a term value';
  end if;
  v_failed := false; v_err := null;
  begin
    insert into public.bmr_accounts (project_id, customer_id, bmr_number, owner_id, schedule_source, installment_count, installment_amount)
    values (v_proj, v_cust, 'GENERATED-NULL-TERMS', v_actor, 'GENERATED', null, null);
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'test 11b failed: GENERATED header accepted null terms';
  end if;
  v_failed := false;
  begin
    update public.bmr_accounts
       set schedule_source = 'LEGACY_IMPORTED', installment_count = 50, installment_amount = 100.00
     where id = v_bmr_l;
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'test 11c failed: LEGACY_IMPORTED accepted non-null terms';
  end if;

  -- 12. R1 promotion: refused with zero schedule rows; after one non-cancelled
  --     row it succeeds, keeps NULL terms, and writes the audit transition.
  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.promote_legacy_bmr_schedule(v_bmr_l, v_actor);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  if not v_failed or position('no imported schedule rows' in coalesce(v_err, '')) = 0 then
    raise exception 'test 12a failed: promotion without schedule rows not refused (%)', coalesce(v_err, 'no error');
  end if;
  reset role;

  insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
    values (v_bmr_l, 1, 2500.00, 'ACTIVE', 0);

  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;
  perform public.promote_legacy_bmr_schedule(v_bmr_l, v_actor);
  reset role;
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr_l and schedule_source = 'LEGACY_IMPORTED'
                    and installment_count is null and installment_amount is null) then
    raise exception 'test 12b failed: promotion did not preserve NULL terms';
  end if;
  if not exists (select 1 from public.audit_logs
                  where entity_id = v_bmr_l and action = 'STATUS_CHANGE'
                    and new_values ->> 'schedule_source' = 'LEGACY_IMPORTED') then
    raise exception 'test 12c failed: promotion audit row missing';
  end if;
  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;
  v_failed := false; v_err := null;
  begin
    perform public.promote_legacy_bmr_schedule(v_bmr_l, v_actor);
  exception when others then v_failed := true; v_err := sqlerrm; end;
  reset role;
  if not v_failed or position('only LEGACY_PENDING can be promoted' in coalesce(v_err, '')) = 0 then
    raise exception 'test 12d failed: second promotion not refused (%)', coalesce(v_err, 'no error');
  end if;

  raise notice 'ALL 00083 LEGACY SCHEDULE TESTS PASSED';
end $$;

rollback;
