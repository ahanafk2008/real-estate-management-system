-- ===========================================================================
-- database guard
-- ===========================================================================
select current_database();

-- ===========================================================================
-- cleanup earlier test artifacts
-- ===========================================================================

\encoding UTF8
-- Disposable DB only: retire artifacts from earlier runs of this test suite.
-- Financial-history tables reject physical deletes, so old test customers are
-- soft-deleted. The identity classifier ignores soft-deleted customers. Each
-- run uses a fresh token so batch ids, names, plot numbers, and BMR numbers do
-- not collide with earlier runs.
update public.customers
   set deleted_at = now()
 where full_name like 'G2 TEST%'
   and deleted_at is null;
delete from public.import_batches where batch_id like 'g2test-20261110C-%';


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- C3 early: create+stage
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
\echo CREATE
select public.create_import_batch('g2test-20261110C-c3', 'g2-test.pdf', 'test-sha', 1, '{"test":true}'::jsonb, null);
\echo STAGE
select public.stage_import_batch('g2test-20261110C-c3', $g2$[{"import_ref":"T-20261110C-C3","entity_type":"CUSTOMER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"full_name":"G2 TEST CUSTOMER THREE 20261110C","father_name":"G2 TEST FATHER THREE","address":"G2 TEST ADDRESS THREE","phone":"01799000001","alternate_phone":null},"raw_payload":{"test":true},"flags":[],"uncertain":false}]$g2$, null);

commit;


-- ===========================================================================
-- C3 early: preview
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.preview_import_batch('g2test-20261110C-c3', null);
commit;


-- ===========================================================================
-- record row g2test-20261110C-c3
-- ===========================================================================

select jsonb_build_object(
  'status', status,
  'created_entity_id', created_entity_id,
  'entity_origin', entity_origin,
  'error', error,
  'updated_at', updated_at
) from public.import_records where batch_id='g2test-20261110C-c3';


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- C1: create+stage
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
\echo CREATE
select public.create_import_batch('g2test-20261110C-c1', 'g2-test.pdf', 'test-sha', 1, '{"test":true}'::jsonb, null);
\echo STAGE
select public.stage_import_batch('g2test-20261110C-c1', $g2$[{"import_ref":"T-20261110C-C1","entity_type":"CUSTOMER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"full_name":"G2 TEST CUSTOMER ONE 20261110C","father_name":"G2 TEST FATHER ONE","address":"G2 TEST ADDRESS ONE","phone":"01799000001","alternate_phone":null},"raw_payload":{"test":true},"flags":[],"uncertain":false}]$g2$, null);

commit;


-- ===========================================================================
-- C1: preview
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.preview_import_batch('g2test-20261110C-c1', null);
commit;


-- ===========================================================================
-- C1: apply customers only
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.apply_import_batch_customers_only('g2test-20261110C-c1', null);
commit;


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- record row g2test-20261110C-c1
-- ===========================================================================

select jsonb_build_object(
  'status', status,
  'created_entity_id', created_entity_id,
  'entity_origin', entity_origin,
  'error', error,
  'updated_at', updated_at
) from public.import_records where batch_id='g2test-20261110C-c1';


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- C2: create+stage
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
\echo CREATE
select public.create_import_batch('g2test-20261110C-c2', 'g2-test.pdf', 'test-sha', 1, '{"test":true}'::jsonb, null);
\echo STAGE
select public.stage_import_batch('g2test-20261110C-c2', $g2$[{"import_ref":"T-20261110C-C2","entity_type":"CUSTOMER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"full_name":"G2 TEST CUSTOMER ONE 20261110C","father_name":"G2 TEST FATHER ONE","address":"G2 TEST ADDRESS ONE","phone":"01799000001","alternate_phone":null},"raw_payload":{"test":true},"flags":[],"uncertain":false}]$g2$, null);

commit;


-- ===========================================================================
-- C2: preview
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.preview_import_batch('g2test-20261110C-c2', null);
commit;


-- ===========================================================================
-- C2: apply customers only
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.apply_import_batch_customers_only('g2test-20261110C-c2', null);
commit;


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- record row g2test-20261110C-c2
-- ===========================================================================

select jsonb_build_object(
  'status', status,
  'created_entity_id', created_entity_id,
  'entity_origin', entity_origin,
  'error', error,
  'updated_at', updated_at
) from public.import_records where batch_id='g2test-20261110C-c2';


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- C4: create+stage
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
\echo CREATE
select public.create_import_batch('g2test-20261110C-c4', 'g2-test.pdf', 'test-sha', 1, '{"test":true}'::jsonb, null);
\echo STAGE
select public.stage_import_batch('g2test-20261110C-c4', $g2$[{"import_ref":"T-20261110C-C4","entity_type":"CUSTOMER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"full_name":"G2 TEST CUSTOMER ONE 20261110C","father_name":"G2 TEST FATHER FOUR","address":"G2 TEST ADDRESS FOUR","phone":"01799000004","alternate_phone":null},"raw_payload":{"test":true},"flags":[],"uncertain":false}]$g2$, null);

commit;


-- ===========================================================================
-- C4: preview
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.preview_import_batch('g2test-20261110C-c4', null);
commit;


-- ===========================================================================
-- C4: apply customers only
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.apply_import_batch_customers_only('g2test-20261110C-c4', null);
commit;


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- record row g2test-20261110C-c4
-- ===========================================================================

select jsonb_build_object(
  'status', status,
  'created_entity_id', created_entity_id,
  'entity_origin', entity_origin,
  'error', error,
  'updated_at', updated_at
) from public.import_records where batch_id='g2test-20261110C-c4';


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- C5: create+stage
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
\echo CREATE
select public.create_import_batch('g2test-20261110C-c5', 'g2-test.pdf', 'test-sha', 1, '{"test":true}'::jsonb, null);
\echo STAGE
select public.stage_import_batch('g2test-20261110C-c5', $g2$[{"import_ref":"T-20261110C-C5","entity_type":"CUSTOMER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"full_name":"G2 TEST CUSTOMER ONE 20261110C","father_name":"G2 TEST FATHER ONE","address":"G2 TEST ADDRESS ONE","phone":null,"alternate_phone":null},"raw_payload":{"test":true},"flags":[],"uncertain":false}]$g2$, null);

commit;


-- ===========================================================================
-- C5: preview
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.preview_import_batch('g2test-20261110C-c5', null);
commit;


-- ===========================================================================
-- C5: apply customers only
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.apply_import_batch_customers_only('g2test-20261110C-c5', null);
commit;


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- record row g2test-20261110C-c5
-- ===========================================================================

select jsonb_build_object(
  'status', status,
  'created_entity_id', created_entity_id,
  'entity_origin', entity_origin,
  'error', error,
  'updated_at', updated_at
) from public.import_records where batch_id='g2test-20261110C-c5';


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- C3: apply customers only
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.apply_import_batch_customers_only('g2test-20261110C-c3', null);
commit;


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- record row g2test-20261110C-c3
-- ===========================================================================

select jsonb_build_object(
  'status', status,
  'created_entity_id', created_entity_id,
  'entity_origin', entity_origin,
  'error', error,
  'updated_at', updated_at
) from public.import_records where batch_id='g2test-20261110C-c3';


-- ===========================================================================
-- C3 preview after C1: create+stage
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
\echo CREATE
select public.create_import_batch('g2test-20261110C-c3-preview', 'g2-test.pdf', 'test-sha', 1, '{"test":true}'::jsonb, null);
\echo STAGE
select public.stage_import_batch('g2test-20261110C-c3-preview', $g2$[{"import_ref":"T-20261110C-C3","entity_type":"CUSTOMER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"full_name":"G2 TEST CUSTOMER THREE 20261110C","father_name":"G2 TEST FATHER THREE","address":"G2 TEST ADDRESS THREE","phone":"01799000001","alternate_phone":null},"raw_payload":{"test":true},"flags":[],"uncertain":false}]$g2$, null);

commit;


-- ===========================================================================
-- C3 preview after C1: preview
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.preview_import_batch('g2test-20261110C-c3-preview', null);
commit;


-- ===========================================================================
-- C6: create+stage
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
\echo CREATE
select public.create_import_batch('g2test-20261110C-c6', 'g2-test.pdf', 'test-sha', 1, '{"test":true}'::jsonb, null);
\echo STAGE
select public.stage_import_batch('g2test-20261110C-c6', $g2$[{"import_ref":"T-20261110C-C6","entity_type":"CUSTOMER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"full_name":"G2 TEST CUSTOMER SIX 20261110C","father_name":"G2 TEST FATHER SIX","address":"G2 TEST ADDRESS SIX","phone":"01799000006","alternate_phone":null},"raw_payload":{"test":true},"flags":[],"uncertain":false}]$g2$, null);

commit;


-- ===========================================================================
-- C6 early: preview
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.preview_import_batch('g2test-20261110C-c6', null);
commit;


-- ===========================================================================
-- C6 insert two matching candidates
-- ===========================================================================

insert into public.customers (full_name, father_name, address, phone, owner_id, company_id) values
  ('G2 TEST CANDIDATE SIX A 20261110C', 'FATHER A', 'ADDRESS A', '01799000006', '9bcc66d6-997a-4672-8f7a-0d0f55630472', 'bbb0618c-60f7-4f16-8d1d-66c7b1e0008c'),
  ('G2 TEST CANDIDATE SIX B 20261110C', 'FATHER B', 'ADDRESS B', '01799000006', '9bcc66d6-997a-4672-8f7a-0d0f55630472', 'bbb0618c-60f7-4f16-8d1d-66c7b1e0008c');


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- C6: apply customers only
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.apply_import_batch_customers_only('g2test-20261110C-c6', null);
commit;


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- record row g2test-20261110C-c6
-- ===========================================================================

select jsonb_build_object(
  'status', status,
  'created_entity_id', created_entity_id,
  'entity_origin', entity_origin,
  'error', error,
  'updated_at', updated_at
) from public.import_records where batch_id='g2test-20261110C-c6';


-- ===========================================================================
-- C6 candidate ids
-- ===========================================================================

select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone) order by id), '[]'::jsonb)
from public.customers where full_name like 'G2 TEST CANDIDATE SIX%20261110C';


-- ===========================================================================
-- C6 preview after candidates: create+stage
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
\echo CREATE
select public.create_import_batch('g2test-20261110C-c6-preview', 'g2-test.pdf', 'test-sha', 1, '{"test":true}'::jsonb, null);
\echo STAGE
select public.stage_import_batch('g2test-20261110C-c6-preview', $g2$[{"import_ref":"T-20261110C-C6","entity_type":"CUSTOMER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"full_name":"G2 TEST CUSTOMER SIX 20261110C","father_name":"G2 TEST FATHER SIX","address":"G2 TEST ADDRESS SIX","phone":"01799000006","alternate_phone":null},"raw_payload":{"test":true},"flags":[],"uncertain":false}]$g2$, null);

commit;


-- ===========================================================================
-- C6 preview after candidates: preview
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.preview_import_batch('g2test-20261110C-c6-preview', null);
commit;


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- C1 replay: apply customers only
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.apply_import_batch_customers_only('g2test-20261110C-c1', null);
commit;


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- record row g2test-20261110C-c1
-- ===========================================================================

select jsonb_build_object(
  'status', status,
  'created_entity_id', created_entity_id,
  'entity_origin', entity_origin,
  'error', error,
  'updated_at', updated_at
) from public.import_records where batch_id='g2test-20261110C-c1';


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- BMR115: create+stage
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
\echo CREATE
select public.create_import_batch('g2test-20261110C-bmr115', 'g2-test.pdf', 'test-sha', 1, '{"test":true}'::jsonb, null);
\echo STAGE
select public.stage_import_batch('g2test-20261110C-bmr115', $g2$[{"import_ref":"T-20261110C-P","entity_type":"PROJECT","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"name":"G2 TEST PROJECT BMR115 20261110C","location":"G2 TEST LOCATION"},"raw_payload":{"test":true},"flags":[],"uncertain":false},{"import_ref":"T-20261110C-BCUST","entity_type":"CUSTOMER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"full_name":"G2 TEST CUSTOMER ONE 20261110C","father_name":"G2 TEST FATHER ONE","address":"G2 TEST ADDRESS ONE","phone":"01799000001","alternate_phone":null},"raw_payload":{"test":true},"flags":[],"uncertain":false},{"import_ref":"T-20261110C-PLOT1","entity_type":"PROPERTY","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"project_ref":"T-20261110C-P","plot_number":"G2T-115-A-20261110C","size":null,"size_unit":"কাঠা","price":null,"notes":null},"raw_payload":{"test":true},"flags":[],"uncertain":false},{"import_ref":"T-20261110C-PLOT2","entity_type":"PROPERTY","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"project_ref":"T-20261110C-P","plot_number":"G2T-115-B-20261110C","size":null,"size_unit":"কাঠা","price":null,"notes":null},"raw_payload":{"test":true},"flags":[],"uncertain":false},{"import_ref":"T-20261110C-BMR","entity_type":"BMR_HEADER","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"bmr_number":"G2T-BMR115-20261110C","customer_ref":"T-20261110C-BCUST","project_ref":"T-20261110C-P","bmr_date_iso":"2004-12-14","booking_date_iso":"2004-12-14","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null},"raw_payload":{"test":true},"flags":[],"uncertain":false},{"import_ref":"T-20261110C-BOOK","entity_type":"BOOKING","parent_ref":null,"source_pages":[1],"source_row_ref":"test","payload":{"bmr_ref":"T-20261110C-BMR","property_ref":"T-20261110C-PLOT1","property_refs":["T-20261110C-PLOT1","T-20261110C-PLOT2"],"booking_date_iso":"2004-12-14","booking_amount":"30000","booking_money_received":"0"},"raw_payload":{"test":true},"flags":[],"uncertain":false}]$g2$, null);

commit;


-- ===========================================================================
-- BMR115: preview
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.preview_import_batch('g2test-20261110C-bmr115', null);
commit;


-- ===========================================================================
-- BMR115: approve
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.approve_import_batch('g2test-20261110C-bmr115', '4a7bbbcf6f60abbf7dba66cda937bb12ba36ab70b8d96f361f84bd791710cade', null);
commit;


-- ===========================================================================
-- BMR115: apply full
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.apply_import_batch('g2test-20261110C-bmr115', null);
commit;


-- ===========================================================================
-- BMR115 after apply
-- ===========================================================================

select jsonb_pretty(jsonb_build_object(
  'bmr', (select jsonb_build_object('id',id,'status',status,'customer_id',customer_id) from public.bmr_accounts where bmr_number='G2T-BMR115-20261110C'),
  'links', (select jsonb_agg(jsonb_build_object('id',id,'property_id',property_id,'status',status,'amount',booking_money_amount) order by booking_money_amount desc, id) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number='G2T-BMR115-20261110C')),
  'link_count', (select count(*) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number='G2T-BMR115-20261110C')),
  'amount_sum', (select sum(booking_money_amount) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number='G2T-BMR115-20261110C')),
  'booking_records', (select count(*) from public.import_records where batch_id='g2test-20261110C-bmr115' and entity_type='BOOKING'),
  'customer', (select jsonb_build_object('id',id,'deleted_at',deleted_at) from public.customers where id='6c78c5a8-454d-4965-8781-e0fd899fbe45'),
  'records', (select jsonb_agg(jsonb_build_object('type',entity_type,'status',status,'origin',entity_origin,'created',created_entity_id) order by entity_type) from public.import_records where batch_id='g2test-20261110C-bmr115')
));


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));


-- ===========================================================================
-- BMR115 replay: apply full
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.apply_import_batch('g2test-20261110C-bmr115', null);
commit;


-- ===========================================================================
-- BMR115 after replay
-- ===========================================================================

select jsonb_build_object(
  'link_count', (select count(*) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number='G2T-BMR115-20261110C')),
  'amount_sum', (select sum(booking_money_amount) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number='G2T-BMR115-20261110C')),
  'booking_records', (select count(*) from public.import_records where batch_id='g2test-20261110C-bmr115' and entity_type='BOOKING'),
  'runs', (select jsonb_agg(jsonb_build_object('mode',mode,'status',status,'applied',summary->>'applied_this_run') order by started_at) from public.import_runs where batch_id='g2test-20261110C-bmr115')
);


-- ===========================================================================
-- BMR115: rollback
-- ===========================================================================
\encoding UTF8
begin;
select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \gset
set local role authenticated;
select public.rollback_import_batch('g2test-20261110C-bmr115', null);
commit;


-- ===========================================================================
-- BMR115 after rollback
-- ===========================================================================

select jsonb_pretty(jsonb_build_object(
  'batch_status', (select status from public.import_batches where batch_id='g2test-20261110C-bmr115'),
  'bmr_status', (select status from public.bmr_accounts where bmr_number='G2T-BMR115-20261110C'),
  'links', (select jsonb_agg(jsonb_build_object('id',id,'status',status,'amount',booking_money_amount) order by id) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number='G2T-BMR115-20261110C')),
  'customer_deleted_at', (select deleted_at from public.customers where id='6c78c5a8-454d-4965-8781-e0fd899fbe45'),
  'customer_phone_rows', (select count(*) from public.customer_phone_numbers where customer_id='6c78c5a8-454d-4965-8781-e0fd899fbe45')
));


-- ===========================================================================
-- state snapshot
-- ===========================================================================

\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='9bcc66d6-997a-4672-8f7a-0d0f55630472' and c.company_id='bbb0618c-60f7-4f16-8d1d-66c7b1e0008c' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));

