-- 00083_legacy_schedule_test.sql (DRAFT — REVIEW ONLY)
-- LEGACY_PENDING header mode (00083). Suite pattern: superuser, one
-- rolled-back transaction. Executed-RPC assertions use only signatures read
-- in full (create_legacy_bmr_header, generate_installments, link_plot_to_bmr);
-- record_payment / correct_bmr_financials / create_land_registration rejections
-- are additionally covered by the EXISTING suites (payment_test.sql etc.)
-- running unchanged against the new guard text — see regression-matrix.md.
--   psql -v ON_ERROR_STOP=1 -f 00083_legacy_schedule_test.sql

\set ON_ERROR_STOP on
\pset pager off
\c postgres

begin;

insert into auth.users (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'legacy-sched@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Sched A"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '')
on conflict (id) do nothing;

do $$
declare
  v_actor uuid := '11111111-1111-1111-1111-111111111111';
  v_proj uuid; v_cust uuid; v_bmr_g uuid; v_bmr_l uuid; v_prop uuid; v_bp uuid;
begin
  insert into public.projects (name, owner_id, company_id) values ('Sched Project', v_actor, null) returning id into v_proj;
  insert into public.customers (full_name, owner_id, company_id) values ('আব্দুল করিম', v_actor, null) returning id into v_cust;

  -- Control: an ordinary GENERATED BMR is unchanged by 00083.
  select public.create_bmr(v_cust, v_proj, 3000.00, v_actor) into v_bmr_g;
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr_g and schedule_source = 'GENERATED'
                    and installment_count = 50 and installment_amount = 3000.00)
  or (select count(*) from public.installments where bmr_id = v_bmr_g) <> 50 then
    raise exception 'test 1 failed: GENERATED BMR changed by 00083';
  end if;

  -- 2. Legacy header: exact number, LEGACY_PENDING, NULL terms, no rows.
  select public.create_legacy_bmr_header(v_cust, v_proj, '315/1908', date '2004-06-15', v_actor) into v_bmr_l;
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr_l and bmr_number = '315/1908'
                    and schedule_source = 'LEGACY_PENDING'
                    and installment_count is null and installment_amount is null
                    and generated_at = timestamptz '2004-06-15 00:00:00+00') then
    raise exception 'test 2 failed: legacy header not created as specified';
  end if;

  -- 3. No installment rows for the pending header.
  if exists (select 1 from public.installments where bmr_id = v_bmr_l) then
    raise exception 'test 3 failed: pending header generated installment rows';
  end if;

  -- 4. Audit + ownership history written.
  if not exists (select 1 from public.audit_logs
                  where entity_id = v_bmr_l and action = 'CREATE' and summary like '%schedule pending%')
  or not exists (select 1 from public.ownership_history where bmr_id = v_bmr_l and reason = 'initial') then
    raise exception 'test 4 failed: audit/ownership history missing for legacy header';
  end if;

  -- 5. generate_installments rejects the pending header.
  begin
    perform public.generate_installments(v_bmr_l, v_actor);
    raise exception 'test 5 failed: generate_installments accepted a pending header';
  exception when others then
    if sqlstate = 'P0001' and position('legacy schedule is pending' in sqlerrm) = 0 then
      raise exception 'test 5 failed with unexpected error: %', sqlerrm;
    end if;
  end;

  -- 6. generate_installments still works on the GENERATED control.
  perform public.generate_installments(v_bmr_g, v_actor); -- must not raise

  -- 7. link_plot_to_bmr succeeds on the pending header (booking terms are
  --    independent of the schedule).
  insert into public.properties (project_id, plot_number, price, owner_id, company_id)
    values (v_proj, 'এ/412', null, v_actor, null) returning id into v_prop;
  select public.link_plot_to_bmr(v_bmr_l, v_prop, date '2004-06-15', 15000.00, v_actor) into v_bp;
  if not exists (select 1 from public.bmr_properties
                  where id = v_bp and bmr_id = v_bmr_l and booking_money_amount = 15000.00
                    and booking_money_received = 0)
  or not exists (select 1 from public.properties where id = v_prop and status = 'BOOKED') then
    raise exception 'test 7 failed: booking link on pending header incorrect';
  end if;

  -- 8. Ledger: schedule_source exposed; pending header shows booking-only
  --    payable (15,000), installments_payable 0, paid 0; control unchanged.
  if not exists (select 1 from public.v_bmr_ledger
                  where bmr_id = v_bmr_l and schedule_source = 'LEGACY_PENDING'
                    and booking_money_payable = 15000.00
                    and installments_payable = 0
                    and total_paid = 0
                    and remaining = 15000.00) then
    raise exception 'test 8 failed: pending header ledger numbers wrong';
  end if;
  if not exists (select 1 from public.v_bmr_ledger
                  where bmr_id = v_bmr_g and schedule_source = 'GENERATED'
                    and installments_payable = 50 * 3000.00) then
    raise exception 'test 8b failed: GENERATED control ledger changed';
  end if;

  -- 9. Guard protects schedule_source (definition contains the new check).
  if not exists (select 1 from pg_catalog.pg_proc p
                  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = 'bmr_accounts_guard'
                   and p.prosrc like '%schedule_source%LEGACY_IMPORTED%') then
    raise exception 'test 9 failed: guard does not protect schedule_source';
  end if;

  -- 10. Constraints: LEGACY rows cannot carry terms; GENERATED cannot be null.
  begin
    update public.bmr_accounts set installment_amount = 100.00 where id = v_bmr_l;
    raise exception 'test 10a failed: legacy header accepted a term value';
  exception when check_violation then null; end;
  begin
    insert into public.bmr_accounts (project_id, customer_id, bmr_number, owner_id, schedule_source, installment_count, installment_amount)
    values (v_proj, v_cust, '999TEST', v_actor, 'GENERATED', null, null);
    raise exception 'test 10b failed: GENERATED header accepted null terms';
  exception when check_violation then null; end;

  raise notice 'ALL 00083 LEGACY SCHEDULE TESTS PASSED';
end $$;

rollback;
