\pset pager off
\pset footer off
\timing on

begin;

select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true);
select set_config('request.jwt.claims', '{"sub":"9bcc66d6-997a-4672-8f7a-0d0f55630472","role":"authenticated"}', true);

create temp table pre_counts (
  table_name text primary key,
  n bigint not null
) on commit drop;

insert into pre_counts (table_name, n)
select 'customers', count(*) from public.customers
union all select 'customer_phone_numbers', count(*) from public.customer_phone_numbers
union all select 'customer_documents', count(*) from public.customer_documents
union all select 'projects', count(*) from public.projects
union all select 'properties', count(*) from public.properties
union all select 'bmr_accounts', count(*) from public.bmr_accounts
union all select 'bmr_properties', count(*) from public.bmr_properties
union all select 'bmr_documents', count(*) from public.bmr_documents
union all select 'payments', count(*) from public.payments
union all select 'installments', count(*) from public.installments
union all select 'payment_allocations', count(*) from public.payment_allocations
union all select 'import_runs', count(*) from public.import_runs
union all select 'import_records', count(*) from public.import_records;

create temp table expected_customers on commit drop as
select import_ref, created_entity_id as customer_id
  from public.import_records
 where batch_id = 'import-batch-20261028'
   and entity_type = 'CUSTOMER'
   and status = 'IMPORTED';

\echo '=== EXPECTED CUSTOMER IDS (FROM CUSTOMERS-ONLY APPLY) ==='
select * from expected_customers order by import_ref;

\echo '=== APPLY DERIVED NORMAL-PATH BATCH ==='
select public.apply_import_batch(
  'g2-derived-normal-20261113-01',
  '9bcc66d6-997a-4672-8f7a-0d0f55630472'
) as applied_batch_id;

\echo '=== TABLE COUNT DELTAS AFTER NORMAL-PATH APPLY ==='
with post_counts as (
  select 'customers' as table_name, count(*) as n from public.customers
  union all select 'customer_phone_numbers', count(*) from public.customer_phone_numbers
  union all select 'customer_documents', count(*) from public.customer_documents
  union all select 'projects', count(*) from public.projects
  union all select 'properties', count(*) from public.properties
  union all select 'bmr_accounts', count(*) from public.bmr_accounts
  union all select 'bmr_properties', count(*) from public.bmr_properties
  union all select 'bmr_documents', count(*) from public.bmr_documents
  union all select 'payments', count(*) from public.payments
  union all select 'installments', count(*) from public.installments
  union all select 'payment_allocations', count(*) from public.payment_allocations
  union all select 'import_runs', count(*) from public.import_runs
  union all select 'import_records', count(*) from public.import_records
)
select p.table_name, p.n as before, a.n as after, a.n - p.n as delta
  from pre_counts p
  join post_counts a using (table_name)
 order by p.table_name;

\echo '=== CUSTOMER REUSE: DERIVED RECORD -> MAIN CUSTOMER ID ==='
select r.import_ref,
       r.created_entity_id,
       r.entity_origin,
       r.status,
       e.customer_id as expected_customer_id,
       (r.created_entity_id = e.customer_id) as same_customer_id
  from public.import_records r
  join expected_customers e using (import_ref)
 where r.batch_id = 'g2-derived-normal-20261113-01'
   and r.entity_type = 'CUSTOMER'
 order by r.import_ref;

\echo '=== CUSTOMER REUSE CHECKS ==='
select count(*) as customer_records,
       count(*) filter (where r.entity_origin = 'REUSED') as reused_records,
       count(*) filter (where r.created_entity_id = e.customer_id) as same_id_records,
       count(*) filter (where r.created_entity_id is distinct from e.customer_id) as mismatched_records
  from public.import_records r
  join expected_customers e using (import_ref)
 where r.batch_id = 'g2-derived-normal-20261113-01'
   and r.entity_type = 'CUSTOMER';

\echo '=== NO DUPLICATE CUSTOMER ROWS ==='
select count(*) as expected_customer_rows_present
  from public.customers c
 where c.id in (select customer_id from expected_customers);

select count(*) as total_customers_after from public.customers;

\echo '=== BMR 115 ACCOUNT-LEVEL BOOKING AMOUNT ==='
select b.id as bmr_id, b.bmr_number, b.booking_money_amount as account_amount,
       b.schedule_source, b.status, b.customer_id, b.project_id
  from public.bmr_accounts b
 where b.bmr_number = '115';

\echo '=== BMR 115 PROPERTY LINKS (AMOUNTS MUST BE NULL / UNALLOCATED) ==='
select bp.id as link_id, p.plot_number, bp.booking_money_amount, bp.status
  from public.bmr_properties bp
  join public.properties p on p.id = bp.property_id
 where bp.bmr_id = (select id from public.bmr_accounts where bmr_number = '115')
 order by p.plot_number;

\echo '=== BMR 115 LEDGER (PAYABLE MUST BE 30000 ONCE) ==='
select bmr_number, booking_money_account_amount, booking_money_model,
       booking_money_allocated, booking_money_unallocated,
       booking_money_payable, total_payable, total_paid, remaining
  from public.v_bmr_ledger
 where bmr_number = '115';

\echo '=== BMR 115 DOUBLE-COUNT CHECK ==='
select
  (select count(*) from public.v_bmr_ledger where bmr_number = '115') as ledger_rows,
  (select count(*) from public.bmr_properties bp
     join public.bmr_accounts b on b.id = bp.bmr_id
    where b.bmr_number = '115') as link_rows,
  (select coalesce(sum(booking_money_payable), 0)
     from public.v_bmr_ledger where bmr_number = '115') as canonical_payable,
  (select coalesce(sum(bp.booking_money_amount), 0)
     from public.bmr_properties bp
     join public.bmr_accounts b on b.id = bp.bmr_id
    where b.bmr_number = '115') as allocated_to_links;

\echo '=== SINGLE-PLOT BOOKING REMAINS LEGACY (BMR 105) ==='
select b.bmr_number, b.booking_money_amount as account_amount,
       l.booking_money_model, l.booking_money_payable,
       bp.booking_money_amount as link_amount, bp.status as link_status
  from public.bmr_accounts b
  join public.v_bmr_ledger l on l.bmr_id = b.id
  join public.bmr_properties bp on bp.bmr_id = b.id
 where b.bmr_number = '105';

\echo '=== AGGREGATE BOOKING PAYABLE: CANONICAL VS NAIVE LINK SUM ==='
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

\echo '=== DERIVED BATCH AFTER APPLY ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash, updated_at
  from public.import_batches
 where batch_id = 'g2-derived-normal-20261113-01';

\echo '=== DERIVED RECORD STATUS COUNTS AFTER APPLY ==='
select entity_type, status, count(*) as n
  from public.import_records
 where batch_id = 'g2-derived-normal-20261113-01'
 group by entity_type, status
 order by entity_type, status;

\echo '=== MAIN BATCH REMAINS DRAFT ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash
  from public.import_batches
 where batch_id = 'import-batch-20261028';

commit;
