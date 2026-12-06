-- _supplementary_probes.sql — Batch 4X pre-implementation integrity probes.
--
-- Runs AFTER the fresh replay (harness + 00001..00072) and the seed, in ONE
-- transaction that ROLLS BACK. Proves the audit points the four suites do not
-- cover end-to-end:
--   P1  record_activity RPC contract: EXACTLY ONE overload, identity args
--       (p_entity_type, p_entity_id, p_limit, p_offset), setof audit_logs,
--       STABLE, SECURITY INVOKER, EXECUTE for authenticated only.
--   P2  ADMIN normal + destructive authority: insert customer/project,
--       create_bmr, then cancel_bmr (destructive) all succeed.
--   P3  STAFF destructive denial: cancel_bmr as the seeded STAFF raises.
--   P4  Activity survives the destructive action: the cancelled BMR's audit
--       rows persist and record_activity still returns them, strictly
--       record-scoped (no customer/project/unrelated rows leak in).
--   P5  Append-only: direct INSERT/UPDATE/DELETE on audit_logs denied.
--   P6  Actor identity protected: write_audit() with a forged actor raises.

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

create temp table probe_results (
  id      serial primary key,
  probe   text,
  passed  boolean,
  detail  text
);

-- id handoff between role-switched do blocks (same session).
create temp table p_4x_ids (
  admin_uid uuid,
  cust_id   uuid,
  proj_id   uuid,
  bmr_id    uuid
);
grant select, insert on p_4x_ids to authenticated;

create or replace function public.p_assert(p_probe text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into probe_results (probe, passed, detail)
  values (p_probe, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- Emulate Supabase's default table grants; RLS is what actually filters.
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
-- Production ACL for the audit trail (00071): RPC-only writes.
revoke insert, update, delete, truncate on public.audit_logs from authenticated;
revoke insert, update, delete, truncate on public.audit_logs from anon;

-- ===========================================================================
-- P1. RPC contract
-- ===========================================================================
do $$
declare
  v_cnt int;
  v_names text;
  v_types text;
  v_meta record;
begin
  select count(*) into v_cnt from pg_proc where proname = 'record_activity';
  perform public.p_assert('P1a record_activity has EXACTLY ONE overload', v_cnt = 1, 'overloads=' || v_cnt);

  select p.proargnames, p.proargtypes, p.provolatile, p.prosecdef, p.proretset,
         p.prorettype::regtype::text as rettype
    into v_meta
    from pg_proc p where p.proname = 'record_activity';
  v_names := array_to_string(v_meta.proargnames, ',');
  v_types := v_meta.proargtypes::text;
  perform public.p_assert('P1b identity args match the app contract (p_entity_type, p_entity_id, p_limit, p_offset)',
    v_names = 'p_entity_type,p_entity_id,p_limit,p_offset', 'names=' || v_names);
  perform public.p_assert('P1c arg types are (text, uuid, int4, int4)', v_types = '25 2950 23 23', 'types=' || v_types);
  perform public.p_assert('P1d returns setof audit_logs, STABLE, SECURITY INVOKER',
    v_meta.rettype = 'audit_logs' and v_meta.provolatile = 's' and v_meta.prosecdef = false and v_meta.proretset,
    format('ret=%s vol=%s secdef=%s retset=%s', v_meta.rettype, v_meta.provolatile, v_meta.prosecdef, v_meta.proretset));
  perform public.p_assert('P1e EXECUTE for authenticated only (not anon, not public)',
    has_function_privilege('authenticated', 'public.record_activity(text,uuid,int,int)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.record_activity(text,uuid,int,int)', 'EXECUTE')
    and not has_function_privilege('public', 'public.record_activity(text,uuid,int,int)', 'EXECUTE'), '');
end $$;

-- ===========================================================================
-- ADMIN (seeded dev admin) scenario: normal ops + destructive authority,
-- run as a real authenticated session so RLS + gates apply.
-- ===========================================================================
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;

-- P2. ADMIN normal operations: create customer + project, then create_bmr.
do $$
declare
  v_admin  uuid := '00000000-0000-0000-0000-000000000001';
  v_cust   uuid;
  v_proj   uuid;
  v_bmr    uuid;
begin
  insert into public.customers (full_name, phone, owner_id, company_id)
  values ('4X Probe Customer', '017000000001', v_admin, public.current_company_id())
  returning id into v_cust;

  insert into public.projects (name, owner_id, company_id)
  values ('4X Probe Project', v_admin, public.current_company_id())
  returning id into v_proj;

  v_bmr := public.create_bmr(v_cust, v_proj, 10000, v_admin);
  perform public.p_assert('P2a ADMIN create_bmr (normal operation) succeeds', v_bmr is not null, 'bmr=' || coalesce(v_bmr::text, 'null'));

  perform public.p_assert('P2b ADMIN created the customer/project rows (owner-bound)',
    v_cust is not null and v_proj is not null, format('cust=%s proj=%s', v_cust, v_proj));

  insert into p_4x_ids (admin_uid, cust_id, proj_id, bmr_id) values (v_admin, v_cust, v_proj, v_bmr);
exception when others then
  perform public.p_assert('P2 ADMIN normal operations', false, sqlerrm);
end $$;

reset role;

-- P3. STAFF destructive denial: cancel_bmr as the seeded STAFF raises.
do $$
declare
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_bmr   uuid;
  v_denied boolean := false;
  v_err   text := '';
begin
  select bmr_id into v_bmr from p_4x_ids limit 1;
  begin
    perform public.cancel_bmr(v_bmr, 'staff must NOT cancel', v_staff);
  exception when others then
    v_denied := true;
    v_err := sqlerrm;
  end;
  perform public.p_assert('P3 STAFF cancel_bmr is DENIED (require_admin wall)', v_denied, v_err);
end $$;

-- P4. Back to the ADMIN session: activity probes after the destructive path.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;

do $$
declare
  v_bmr  uuid;
  v_cust uuid;
  v_cnt  int;
  v_foreign int;
begin
  select bmr_id, cust_id into v_bmr, v_cust from p_4x_ids limit 1;

  -- P4-precondition: the destructive (ADMIN) cancel itself succeeds.
  perform public.cancel_bmr(v_bmr, '4X audit integrity probe', '00000000-0000-0000-0000-000000000001');

  select count(*) into v_cnt from public.audit_logs
   where entity_type = 'bmr_accounts' and entity_id = v_bmr;
  perform public.p_assert('P4a ADMIN cancel_bmr (destructive) succeeded AND its audit rows persist (>= 2: create + cancel)',
    v_cnt >= 2, 'rows=' || v_cnt);

  select count(*) into v_cnt from public.record_activity('bmr_accounts', v_bmr);
  perform public.p_assert('P4b record_activity returns the cancelled BMR timeline (>= 2)',
    v_cnt >= 2, 'rows=' || v_cnt);

  select count(*) into v_foreign
    from public.record_activity('bmr_accounts', v_bmr)
   where entity_id <> v_bmr
      or entity_type <> 'bmr_accounts';
  perform public.p_assert('P4c BMR timeline is strictly record-scoped (only the BMR''s own rows)',
    v_foreign = 0, 'foreign/other-entity rows=' || v_foreign);

  select count(*) into v_cnt from public.record_activity('customers', v_cust);
  perform public.p_assert('P4d customer timeline includes its own + its BMR''s rows (>= 2)',
    v_cnt >= 2, 'rows=' || v_cnt);

  select count(*) into v_foreign
    from public.record_activity('customers', v_cust)
   where entity_type = 'projects'
      or (entity_id <> v_cust and entity_type <> 'bmr_accounts');
  perform public.p_assert('P4e customer timeline contains NO project/unrelated rows',
    v_foreign = 0, 'unrelated rows=' || v_foreign);
exception when others then
  perform public.p_assert('P4 activity survives destructive actions', false, sqlerrm);
end $$;

-- P5. Append-only: direct writes to audit_logs are denied.
do $$
declare
  v_denied boolean;
  v_err text;
begin
  v_denied := false; v_err := '';
  begin
    insert into public.audit_logs (actor_id, action, entity_type, entity_id)
    values (auth.uid(), 'FORGED', 'customers', gen_random_uuid());
  exception when others then v_denied := true; v_err := sqlerrm;
  end;
  perform public.p_assert('P5a direct INSERT into audit_logs denied', v_denied, v_err);

  v_denied := false; v_err := '';
  begin
    update public.audit_logs set summary = 'TAMPERED' where true;
  exception when others then v_denied := true; v_err := sqlerrm;
  end;
  perform public.p_assert('P5b direct UPDATE of audit_logs denied', v_denied, v_err);

  v_denied := false; v_err := '';
  begin
    delete from public.audit_logs where true;
  exception when others then v_denied := true; v_err := sqlerrm;
  end;
  perform public.p_assert('P5c direct DELETE of audit_logs denied', v_denied, v_err);
end $$;

-- P6. Actor identity protected: forged actor in write_audit raises.
do $$
declare
  v_forged uuid := '99999999-9999-9999-9999-999999999999';
  v_denied boolean := false;
  v_err text := '';
begin
  begin
    perform public.write_audit(v_forged, 'FORGED_ACTION', 'customers', gen_random_uuid(), 'spoof attempt');
  exception when others then
    v_denied := true; v_err := sqlerrm;
  end;
  perform public.p_assert('P6 write_audit with a forged actor (p_actor_id != auth.uid()) is rejected',
    v_denied, v_err);
end $$;

reset role;

-- ---------------------------------------------------------------------------
-- Summary + gate
-- ---------------------------------------------------------------------------
do $$
declare
  v_total int; v_fail int; r record;
begin
  select count(*), count(*) filter (where not passed) into v_total, v_fail from probe_results;
  if v_fail = 0 and v_total > 0 then
    raise notice 'BATCH 4X SUPPLEMENTARY PROBES: %/% passed', v_total, v_total;
    raise notice 'BATCH 4X SUPPLEMENTARY PROBES PASSED';
  else
    raise notice 'BATCH 4X SUPPLEMENTARY PROBES FAILED (% of % failed)', v_fail, v_total;
    for r in select probe, detail from probe_results where not passed order by id loop
      raise notice '  FAIL %  [%]', r.probe, r.detail;
    end loop;
  end if;
end $$;

rollback;

