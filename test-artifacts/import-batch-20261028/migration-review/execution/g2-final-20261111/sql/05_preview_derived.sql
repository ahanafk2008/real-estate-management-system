\pset pager off
\pset footer off
\timing on

begin;

select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true);
select set_config('request.jwt.claims', '{"sub":"9bcc66d6-997a-4672-8f7a-0d0f55630472","role":"authenticated"}', true);

\echo '=== PREVIEW DERIVED NORMAL-PATH BATCH ==='
select public.preview_import_batch(
  'g2-derived-normal-20261113-01',
  '9bcc66d6-997a-4672-8f7a-0d0f55630472'
) as preview_result;

\echo '=== DERIVED BATCH AFTER PREVIEW ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash, updated_at
  from public.import_batches
 where batch_id = 'g2-derived-normal-20261113-01';

\echo '=== DERIVED RECORD STATUS COUNTS AFTER PREVIEW ==='
select entity_type, status, count(*) as n, min(error) as sample_error
  from public.import_records
 where batch_id = 'g2-derived-normal-20261113-01'
 group by entity_type, status
 order by entity_type, status;

\echo '=== CUSTOMER CLASSIFICATION AGAINST EXISTING ROWS (EXPECTED REUSE) ==='
select r.import_ref,
       c.j->>'action' as action,
       c.j->>'customer_id' as customer_id,
       c.j->>'reason' as reason,
       c.j->>'matched_by' as matched_by
  from public.import_records r
  cross join lateral public.classify_import_customer(r.owner_id, r.company_id, r.payload) as c(j)
 where r.batch_id = 'g2-derived-normal-20261113-01'
   and r.entity_type = 'CUSTOMER'
 order by r.import_ref;

\echo '=== MAIN BATCH REMAINS DRAFT ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash
  from public.import_batches
 where batch_id = 'import-batch-20261028';

commit;
