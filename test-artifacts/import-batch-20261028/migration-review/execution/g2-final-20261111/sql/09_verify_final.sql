\pset pager off
\pset footer off
\timing on

begin;

select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true);
select set_config('request.jwt.claims', '{"sub":"9bcc66d6-997a-4672-8f7a-0d0f55630472","role":"authenticated"}', true);

\echo '=== MIGRATION HISTORY ==='
select version, name
  from supabase_migrations.schema_migrations
 where version in ('00086', '00087', '00088')
 order by version;

\echo '=== 00088 OBJECTS PRESENT ==='
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'bmr_accounts'
      and column_name = 'booking_money_amount') as account_amount_column,
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'v_bmr_ledger'
      and column_name in ('booking_money_account_amount','booking_money_model','booking_money_allocated','booking_money_unallocated')) as ledger_columns,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('bmr_booking_money_payable','bmr_booking_money_allocated','bmr_booking_money_unallocated','edit_bmr_booking_money')) as helper_functions;

\echo '=== BMR 115 ACCOUNT (MUST BE ONE 30000 BOOKING) ==='
select b.id as bmr_id, b.bmr_number, b.customer_id, b.project_id,
       b.booking_money_amount as account_booking_money,
       b.schedule_source, b.status
  from public.bmr_accounts b
 where b.bmr_number = '115';

\echo '=== BMR 115 PLOT ASSOCIATIONS (AMOUNTS MUST BE NULL) ==='
select bp.id as link_id, p.plot_number, bp.booking_date,
       bp.booking_money_amount as plot_allocation,
       bp.booking_money_received, bp.status as link_status
  from public.bmr_properties bp
  join public.properties p on p.id = bp.property_id
 where bp.bmr_id = (select id from public.bmr_accounts where bmr_number = '115')
 order by p.plot_number;

\echo '=== BMR 115 LEDGER (ONE ROW, PAYABLE 30000 ONCE) ==='
select bmr_number, booking_money_account_amount, booking_money_model,
       booking_money_allocated, booking_money_unallocated,
       booking_money_payable, booking_money_paid, total_payable, total_paid, remaining
  from public.v_bmr_ledger
 where bmr_number = '115';

\echo '=== BMR 115 DOUBLE-COUNT / ACCOUNTING CHECKS ==='
select
  (select count(*) from public.v_bmr_ledger where bmr_number = '115') as ledger_rows,
  (select count(*) from public.bmr_properties bp
     join public.bmr_accounts b on b.id = bp.bmr_id
    where b.bmr_number = '115') as link_rows,
  (select count(*) from public.bmr_properties bp
     join public.bmr_accounts b on b.id = bp.bmr_id
    where b.bmr_number = '115' and bp.booking_money_amount is null) as null_allocation_links,
  (select coalesce(sum(booking_money_payable), 0)
     from public.v_bmr_ledger where bmr_number = '115') as canonical_payable,
  (select coalesce(sum(bp.booking_money_amount), 0)
     from public.bmr_properties bp
     join public.bmr_accounts b on b.id = bp.bmr_id
    where b.bmr_number = '115') as allocated_to_links,
  public.bmr_booking_money_payable((select id from public.bmr_accounts where bmr_number = '115')) as helper_payable,
  public.bmr_booking_money_allocated((select id from public.bmr_accounts where bmr_number = '115')) as helper_allocated,
  public.bmr_booking_money_unallocated((select id from public.bmr_accounts where bmr_number = '115')) as helper_unallocated;

\echo '=== SINGLE-PLOT IMPORTED BMR 105 REMAINS LEGACY ==='
select b.bmr_number, b.booking_money_amount as account_amount,
       l.booking_money_model, l.booking_money_payable,
       bp.booking_money_amount as link_amount, bp.status as link_status
  from public.bmr_accounts b
  join public.v_bmr_ledger l on l.bmr_id = b.id
  join public.bmr_properties bp on bp.bmr_id = b.id
 where b.bmr_number = '105';

\echo '=== ALL LEGACY BMRs (ACCOUNT AMOUNT NULL, PLOT MODEL) ==='
select l.booking_money_model, count(*) as bmrs
  from public.v_bmr_ledger l
 group by l.booking_money_model
 order by l.booking_money_model;

select count(*) as legacy_bmrs_with_account_amount
  from public.bmr_accounts
 where booking_money_amount is not null
   and bmr_number not in ('115');

\echo '=== AGGREGATE FOR THE 8 IMPORTED BMRs: CANONICAL VS RECONSTRUCTED VS NAIVE LINK SUM ==='
with new_bmrs as (
  select b.id
    from public.bmr_accounts b
   where b.bmr_number in ('105','107','113','114','115','126','127','147')
)
select
  (select sum(l.booking_money_payable)
     from public.v_bmr_ledger l
    where l.bmr_id in (select id from new_bmrs)) as canonical_ledger_sum,
  (select coalesce(sum(b.booking_money_amount), 0)
     from public.bmr_accounts b
    where b.id in (select id from new_bmrs)
      and b.booking_money_amount is not null)
  +
  (select coalesce(sum(bp.booking_money_amount), 0)
     from public.bmr_properties bp
     join public.bmr_accounts b on b.id = bp.bmr_id
    where b.id in (select id from new_bmrs)
      and b.booking_money_amount is null) as reconstructed_sum,
  (select coalesce(sum(coalesce(bp.booking_money_amount, b.booking_money_amount)), 0)
     from public.bmr_properties bp
     join public.bmr_accounts b on b.id = bp.bmr_id
    where b.id in (select id from new_bmrs)) as naive_link_sum;

\echo '=== CUSTOMERS-ONLY RESULT: 8 IMPORTED CUSTOMERS ==='
select import_ref, status, entity_origin, created_entity_id
  from public.import_records
 where batch_id = 'import-batch-20261028'
   and entity_type = 'CUSTOMER'
   and status = 'IMPORTED'
 order by import_ref;

\echo '=== DERIVED NORMAL PATH: SAME 8 CUSTOMER IDS, REUSED ==='
select r.import_ref, r.entity_origin, r.status, r.created_entity_id,
       m.created_entity_id as customers_only_id,
       (r.created_entity_id = m.created_entity_id) as same_id
  from public.import_records r
  join public.import_records m
    on m.batch_id = 'import-batch-20261028'
   and m.import_ref = r.import_ref
   and m.entity_type = 'CUSTOMER'
   and m.status = 'IMPORTED'
 where r.batch_id = 'g2-derived-normal-20261113-01'
   and r.entity_type = 'CUSTOMER'
 order by r.import_ref;

select count(*) as derived_customer_records,
       count(*) filter (where r.entity_origin = 'REUSED') as reused,
       count(*) filter (where r.created_entity_id = m.created_entity_id) as same_id
  from public.import_records r
  join public.import_records m
    on m.batch_id = 'import-batch-20261028'
   and m.import_ref = r.import_ref
   and m.entity_type = 'CUSTOMER'
   and m.status = 'IMPORTED'
 where r.batch_id = 'g2-derived-normal-20261113-01'
   and r.entity_type = 'CUSTOMER';

\echo '=== NO DUPLICATES: RE-CLASSIFY THE ACTUAL G2 CUSTOMER RECORDS ==='
select r.import_ref, c.j->>'action' as action, c.j->>'customer_id' as customer_id,
       c.j->>'reason' as reason
  from public.import_records r
  cross join lateral public.classify_import_customer(r.owner_id, r.company_id, r.payload) as c(j)
 where r.batch_id = 'import-batch-20261028'
   and r.entity_type = 'CUSTOMER'
   and r.status = 'IMPORTED'
 order by r.import_ref;

\echo '=== EXACTLY ONE CUSTOMER ROW PER IMPORTED ID ==='
select count(*) as requested_ids,
       count(distinct c.id) as distinct_customer_rows
  from public.customers c
 where c.id in (
   select created_entity_id from public.import_records
    where batch_id = 'import-batch-20261028'
      and entity_type = 'CUSTOMER' and status = 'IMPORTED'
 );

\echo '=== HELD CUSTOMERS REMAIN HELD (5, UNCHANGED) ==='
select import_ref, status, error, updated_at
  from public.import_records
 where batch_id = 'import-batch-20261028'
   and entity_type = 'CUSTOMER'
   and status = 'ERROR'
 order by import_ref;

select count(*) as held_customer_records,
       count(*) filter (where updated_at = '2026-11-10 04:34:20.792645+00') as unchanged_since_hold
  from public.import_records
 where batch_id = 'import-batch-20261028'
   and entity_type = 'CUSTOMER'
   and status = 'ERROR';

\echo '=== WHOLE-DATABASE COUNTS AFTER ALL TESTS ==='
select 'customers' as table_name, count(*) as n from public.customers
union all select 'customer_phone_numbers', count(*) from public.customer_phone_numbers
union all select 'projects', count(*) from public.projects
union all select 'properties', count(*) from public.properties
union all select 'bmr_accounts', count(*) from public.bmr_accounts
union all select 'bmr_properties', count(*) from public.bmr_properties
union all select 'installments', count(*) from public.installments
union all select 'payments', count(*) from public.payments
union all select 'payment_allocations', count(*) from public.payment_allocations
order by table_name;

\echo '=== ACTUAL G2 BATCH RECORD STATUS COUNTS ==='
select entity_type, status, count(*) as n
  from public.import_records
 where batch_id = 'import-batch-20261028'
 group by entity_type, status
 order by entity_type, status;

\echo '=== MAIN BATCH MUST REMAIN DRAFT WITH NO APPROVAL ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash, updated_at
  from public.import_batches
 where batch_id = 'import-batch-20261028';

\echo '=== NO FULL APPLY / APPROVE / ROLLBACK RUN ON THE MAIN BATCH ==='
select mode, status, count(*) as runs
  from public.import_runs
 where batch_id = 'import-batch-20261028'
 group by mode, status
 order by mode, status;

\echo '=== DERIVED DISPOSABLE BATCH FINAL STATE ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash
  from public.import_batches
 where batch_id = 'g2-derived-normal-20261113-01';

commit;
