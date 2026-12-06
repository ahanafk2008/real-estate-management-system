\pset pager off
\pset footer off

\echo '=== BATCH STATE BEFORE CUSTOMERS-ONLY APPLY ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash,
       created_at, updated_at
  from public.import_batches
 where batch_id = 'import-batch-20261028';

\echo '=== IMPORT RECORD STATUS COUNTS BEFORE ==='
select entity_type, status, count(*) as n
  from public.import_records
 where batch_id = 'import-batch-20261028'
 group by entity_type, status
 order by entity_type, status;

\echo '=== CUSTOMER RECORDS BEFORE ==='
select import_ref, status, flags, error,
       payload->>'full_name' as full_name,
       payload->>'phone' as phone,
       created_entity_id, entity_origin, updated_at
  from public.import_records
 where batch_id = 'import-batch-20261028'
   and entity_type = 'CUSTOMER'
 order by status, import_ref;

\echo '=== TABLE COUNTS BEFORE ==='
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
order by table_name;

\echo '=== IMPORT RUNS BEFORE ==='
select id, mode, status, actor_id, summary, started_at, finished_at
  from public.import_runs
 where batch_id = 'import-batch-20261028'
 order by started_at;

\echo '=== MAX AUDIT TIMESTAMP BEFORE ==='
select max(created_at) as max_audit_created_at from public.audit_logs;
