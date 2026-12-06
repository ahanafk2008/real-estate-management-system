\pset pager off
\pset footer off
\timing on

begin;

-- Simulate the signed-in admin session used by the app/PostgREST layer.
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

\echo '=== APPLY CUSTOMERS ONLY ==='
select public.apply_import_batch_customers_only(
  'import-batch-20261028',
  '9bcc66d6-997a-4672-8f7a-0d0f55630472'
) as applied_this_run;

\echo '=== TABLE COUNT DELTAS AFTER CUSTOMERS-ONLY APPLY ==='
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

\echo '=== CUSTOMER RECORDS AFTER ==='
select import_ref, status, flags,
       payload->>'full_name' as full_name,
       payload->>'phone' as phone,
       created_entity_id, entity_origin, error, updated_at
  from public.import_records
 where batch_id = 'import-batch-20261028'
   and entity_type = 'CUSTOMER'
 order by status, import_ref;

\echo '=== APPLY RUN SUMMARY ==='
select id, mode, status, actor_id, summary, started_at, finished_at
  from public.import_runs
 where batch_id = 'import-batch-20261028'
   and mode = 'APPLY_CUSTOMERS_ONLY'
 order by started_at desc
 limit 1;

\echo '=== BATCH STATE AFTER (should remain DRAFT with null approvals) ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash, updated_at
  from public.import_batches
 where batch_id = 'import-batch-20261028';

commit;
