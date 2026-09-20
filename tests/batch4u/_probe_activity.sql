-- probe: runtime behaviour of the Batch 4U activity layer (throwaway container).
-- Each probe is its OWN transaction (production shape: one request = one
-- transaction), so the per-transaction de-duplication is exercised honestly.
\set ON_ERROR_STOP on
\pset pager off
\c postgres

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
grant usage on schema auth to authenticated;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);

-- 1. direct INSERT as the seeded ADMIN: the deferred trigger records it.
begin;
set role authenticated;
insert into public.customers (full_name, phone, address) values ('Probe Customer', '01711111111', 'Dhaka');
set constraints all immediate;
reset role;
select 'INSERT' as probe, action, entity_type, summary, company_id is not null as has_company,
       new_values ->> 'full_name' as new_name, new_values ->> 'address' as new_address,
       old_values is null as old_is_null
  from public.audit_logs
 where entity_type = 'customers' and summary like '%Probe Customer%' and created_at = now();
rollback;

-- 2. UPDATE of a seeded customer: only changed business columns in the diff.
begin;
set role authenticated;
update public.customers set address = 'Chattogram x'
 where full_name = (select min(full_name) from public.customers);
set constraints all immediate;
reset role;
select 'UPDATE' as probe, action, old_values, new_values, summary
  from public.audit_logs
 where entity_type = 'customers' and action = 'UPDATE' and created_at = now();
rollback;

-- 3. session-less write (trusted infrastructure, e.g. seeds): not audited.
select set_config('request.jwt.claim.sub', '', false);
begin;
insert into public.customers (full_name, phone, owner_id)
values ('Probe Sessionless', '01722222222', '00000000-0000-0000-0000-000000000001');
set constraints all immediate;
select 'SESSIONLESS' as probe, count(*) as audit_rows
  from public.audit_logs where summary like '%Probe Sessionless%';
rollback;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
rollback;

-- 4. record_activity as ADMIN and as STAFF (same company).
begin;
set role authenticated;
select 'ADMIN_TIMELINE' as probe, count(*) as events
  from public.record_activity('customers', (select id from public.customers order by id limit 1));
select 'UNKNOWN_TYPE' as probe, count(*) as events
  from public.record_activity('nonsense_table', gen_random_uuid());
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
select 'STAFF_AUDIT_ROWS' as probe, count(*) as rows from public.audit_logs;
select 'STAFF_TIMELINE' as probe, count(*) as events
  from public.record_activity('customers', (select id from public.customers order by id limit 1));
select 'STAFF_BMR_TIMELINE' as probe, count(*) as events
  from public.record_activity('bmr_accounts', (select id from public.bmr_accounts order by id limit 1));
reset role;
rollback;

-- 5. audit trail is not client-writable.
begin;
set role authenticated;
do $$
begin
  begin
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, summary)
    values (auth.uid(), 'CREATE', 'customers', gen_random_uuid(), 'forged');
    raise notice 'FORGED INSERT: SUCCEEDED (BAD)';
  exception when others then
    raise notice 'FORGED INSERT BLOCKED: %', sqlerrm;
  end;
  begin
    update public.audit_logs set summary = 'tampered';
    raise notice 'TAMPER UPDATE: rows=% (0 expected: no policy)', (select count(*) from public.audit_logs where summary = 'tampered');
  exception when others then
    raise notice 'TAMPER UPDATE BLOCKED: %', sqlerrm;
  end;
end $$;
reset role;
rollback;