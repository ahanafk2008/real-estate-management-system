\pset pager off
\pset footer off
\timing on

begin;

select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true);
select set_config('request.jwt.claims', '{"sub":"9bcc66d6-997a-4672-8f7a-0d0f55630472","role":"authenticated"}', true);

\echo '=== BMR 115 BEFORE ROLLBACK-ONLY PAYMENT TEST ==='
select b.id, b.bmr_number, b.booking_money_amount, b.schedule_source,
       l.booking_money_payable, l.booking_money_paid, l.remaining
  from public.bmr_accounts b
  join public.v_bmr_ledger l on l.bmr_id = b.id
 where b.bmr_number = '115';

-- The imported BMR is LEGACY_PENDING, which intentionally blocks record_payment
-- until the historical schedule is resolved. For this isolated rollback-only
-- test, let the fixture pass that gate without touching the schedule terms.
update public.bmr_accounts
   set schedule_source = 'LEGACY_IMPORTED'
 where bmr_number = '115';

create temp table test_bmr on commit drop as
select id as bmr_id from public.bmr_accounts where bmr_number = '115';

create temp table test_link on commit drop as
select bp.id as link_id
  from public.bmr_properties bp
  join public.bmr_accounts b on b.id = bp.bmr_id
 where b.bmr_number = '115'
 order by bp.id
 limit 1;

\echo '=== RECORD 25000 BOOKING PAYMENT AGAINST THE ACCOUNT ==='
select public.record_payment(
  (select bmr_id from test_bmr),
  25000,
  '2026-11-13',
  'CASH',
  jsonb_build_array(jsonb_build_object(
    'type', 'BOOKING',
    'target_id', (select link_id from test_link),
    'amount', 25000
  )),
  '9bcc66d6-997a-4672-8f7a-0d0f55630472',
  'G2T-BMR115-20261113-01',
  null, null, null, null, null,
  'rollback-only account-model payment test'
) as payment_id;

\echo '=== LEDGER AFTER 25000 (PAYABLE 30000, PAID 25000, REMAINING 5000) ==='
select bmr_number, booking_money_model, booking_money_account_amount,
       booking_money_payable, booking_money_paid, booking_money_unallocated,
       remaining
  from public.v_bmr_ledger
 where bmr_number = '115';

create temp table test_payment_before_second on commit drop as
select id, amount from public.payments where bmr_id = (select bmr_id from test_bmr);

\echo '=== SECOND PAYMENT OF 6000 MUST BE REJECTED BY THE ACCOUNT CAP ==='
do $$
declare
  v_error text;
begin
  begin
    perform public.record_payment(
      (select bmr_id from test_bmr),
      6000,
      '2026-11-13',
      'CASH',
      jsonb_build_array(jsonb_build_object(
        'type', 'BOOKING',
        'target_id', (select link_id from test_link),
        'amount', 6000
      )),
      '9bcc66d6-997a-4672-8f7a-0d0f55630472',
      'G2T-BMR115-20261113-02',
      null, null, null, null, null,
      'rollback-only over-allocation test'
    );
    raise exception 'EXPECTED_REJECTION_DID_NOT_OCCUR';
  exception when others then
    v_error := sqlerrm;
    if v_error = 'EXPECTED_REJECTION_DID_NOT_OCCUR' then
      raise;
    end if;
    raise notice 'EXPECTED_REJECTION: %', v_error;
  end;
end $$;

\echo '=== LEDGER AFTER REJECTED 6000 (MUST BE UNCHANGED) ==='
select bmr_number, booking_money_model, booking_money_account_amount,
       booking_money_payable, booking_money_paid, booking_money_unallocated,
       remaining
  from public.v_bmr_ledger
 where bmr_number = '115';

\echo '=== PAYMENT COUNT AFTER REJECTION (MUST STAY 1) ==='
select count(*) as payment_rows,
       coalesce(sum(amount), 0) as payment_total
  from public.payments
 where bmr_id = (select bmr_id from test_bmr);

\echo '=== ACTIVE BOOKING ALLOCATIONS AFTER REJECTION (MUST STAY 25000 ON ONE LINK) ==='
select count(*) as allocation_rows,
       coalesce(sum(amount), 0) as allocation_total,
       count(*) filter (where bmr_property_id is not null) as link_rows
  from public.payment_allocations
 where bmr_id = (select bmr_id from test_bmr)
   and allocation_type = 'BOOKING'
   and status = 'ACTIVE';

-- Nothing from this payment exercise may persist.
rollback;

\echo '=== BMR 115 AFTER ROLLBACK (MUST BE 0 PAID AGAIN) ==='
select b.bmr_number, b.booking_money_amount, b.schedule_source,
       l.booking_money_payable, l.booking_money_paid, l.remaining,
       (select count(*) from public.payments p where p.bmr_id = b.id) as all_payment_rows
  from public.bmr_accounts b
  join public.v_bmr_ledger l on l.bmr_id = b.id
 where b.bmr_number = '115';
