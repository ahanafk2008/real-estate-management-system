\pset pager off
\pset footer off

\echo '=== FINAL SAFETY SNAPSHOT ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash, updated_at
  from public.import_batches
 where batch_id = 'import-batch-20261028';

select mode, status, count(*) as runs
  from public.import_runs
 where batch_id = 'import-batch-20261028'
 group by mode, status
 order by mode, status;

\echo '=== FINAL WHOLE-DATABASE COUNTS ==='
select 'customers' as table_name, count(*) as n from public.customers
union all select 'projects', count(*) from public.projects
union all select 'properties', count(*) from public.properties
union all select 'bmr_accounts', count(*) from public.bmr_accounts
union all select 'bmr_properties', count(*) from public.bmr_properties
union all select 'installments', count(*) from public.installments
union all select 'payments', count(*) from public.payments
union all select 'payment_allocations', count(*) from public.payment_allocations
order by table_name;

\echo '=== FINAL BMR 115 STATE ==='
select b.bmr_number, b.booking_money_amount, b.schedule_source,
       (select count(*) from public.bmr_properties bp where bp.bmr_id = b.id) as links,
       (select count(*) from public.bmr_properties bp where bp.bmr_id = b.id and bp.booking_money_amount is null) as null_links,
       l.booking_money_model, l.booking_money_payable, l.booking_money_paid, l.remaining,
       (select count(*) from public.payments p where p.bmr_id = b.id) as payment_rows
  from public.bmr_accounts b
  join public.v_bmr_ledger l on l.bmr_id = b.id
 where b.bmr_number = '115';

\echo '=== FINAL MIGRATION RECORD ==='
select version, name from supabase_migrations.schema_migrations where version = '00088';

\echo '=== DERIVED TEST BATCH FINAL STATE ==='
select batch_id, status, approved_by, approved_at from public.import_batches
 where batch_id = 'g2-derived-normal-20261113-01';
