-- ============================================================================
-- 00072: record_activity() record-scope repair (Batch 4W hotfix follow-up).
--
-- Bug (discovered during the Batch 4W hotfix verification, present in 00071):
--
--   The `scope` CTE's first branch is `select p_entity_id where case ... end`,
--   so — across the UNION — the CTE's column is named `p_entity_id`. The final
--   filter then reads:
--
--       where l.entity_id in (select entity_id from scope)
--
--   Inside that subquery, unqualified `entity_id` does NOT match any scope
--   column; PostgreSQL resolves it as a correlated reference to the OUTER
--   `l.entity_id`. The predicate therefore degenerates to a tautology
--   (`l.entity_id IN (l.entity_id)`): every audit row with a non-NULL
--   entity_id that passes the company SELECT policy leaks into EVERY record
--   timeline (e.g. profiles/MFA/system entries appear on a customer page).
--
--   Company isolation stays safe (the RLS policy still applies — the bug is
--   within-company only) and audit integrity is untouched, but record
--   timelines are not record-scoped, violating the product requirement that
--   each detail page shows only the work performed on that record.
--
-- Fix (function body only — signature, SECURITY INVOKER, STABLE, language,
-- search_path, grants and the related-entity graph are unchanged):
--
--   * the CTE's column is declared explicitly: `scope(entity_id) as (...)`,
--   * the final filter references it qualified: `(select s.entity_id from scope s)`,
--     so the subquery can never fall back to the outer `l.entity_id`.
--
-- Behaviour after the fix:
--   record_activity('bmr_accounts', BMR_ID) returns ONLY audit rows whose
--   entity_id is in the resolved related-entity scope of that BMR (its own
--   events plus its payments/refunds/charges/plot links/ownership/documents/
--   registrations, per the 00071 graph). A cross-company or non-existent id
--   still resolves to an EMPTY timeline (the graph is resolved under the
--   caller's RLS). Nothing else changes: audit_logs structure, RLS,
--   permissions, ownership and financial logic are untouched.
--
-- Regression coverage: supabase/tests/record_activity_scope_test.sql
-- ============================================================================

create or replace function public.record_activity(
  p_entity_type text,
  p_entity_id   uuid,
  p_limit       int default 50,
  p_offset      int default 0)
returns setof public.audit_logs
language sql
stable
security invoker
set search_path = public
as $$
  with
  -- BMRs whose CHILD events belong to a customer- or BMR-centred timeline.
  child_bmrs as (
    select b.id
      from public.bmr_accounts b
     where (p_entity_type = 'bmr_accounts' and b.id = p_entity_id)
        or (p_entity_type = 'customers'    and b.customer_id = p_entity_id)
  ),
  -- The single BMR a child record belongs to.
  own_bmr as (
    select x.bmr_id from public.payments x
      where p_entity_type = 'payments' and x.id = p_entity_id
    union
    select x.bmr_id from public.refunds x
      where p_entity_type = 'refunds' and x.id = p_entity_id
    union
    select x.bmr_id from public.installments x
      where p_entity_type = 'installments' and x.id = p_entity_id
    union
    select x.bmr_id from public.development_charges x
      where p_entity_type = 'development_charges' and x.id = p_entity_id
    union
    select x.bmr_id from public.registration_charges x
      where p_entity_type = 'registration_charges' and x.id = p_entity_id
    union
    select x.bmr_id from public.land_registrations x
      where p_entity_type = 'land_registrations' and x.id = p_entity_id
    union
    select x.bmr_id from public.bmr_properties x
      where p_entity_type = 'bmr_properties' and x.id = p_entity_id
    union
    select x.bmr_id from public.ownership_history x
      where p_entity_type = 'ownership_history' and x.id = p_entity_id
    union
    select x.bmr_id from public.bmr_documents x
      where p_entity_type = 'bmr_documents' and x.id = p_entity_id
  ),
  -- 00072 FIX: the CTE column is declared EXPLICITLY as entity_id (in 00071 it
  -- silently inherited the name p_entity_id from the first branch, and the
  -- unqualified final filter below degenerated into a correlated tautology).
  scope(entity_id) as (
    -- The record itself — only when the caller can actually read it (RLS).
    select p_entity_id
     where case p_entity_type
       when 'customers'              then exists (select 1 from public.customers r              where r.id = p_entity_id)
       when 'projects'               then exists (select 1 from public.projects r               where r.id = p_entity_id)
       when 'properties'             then exists (select 1 from public.properties r             where r.id = p_entity_id)
       when 'bmr_accounts'           then exists (select 1 from public.bmr_accounts r           where r.id = p_entity_id)
       when 'payments'               then exists (select 1 from public.payments r               where r.id = p_entity_id)
       when 'refunds'                then exists (select 1 from public.refunds r                where r.id = p_entity_id)
       when 'installments'           then exists (select 1 from public.installments r           where r.id = p_entity_id)
       when 'development_charges'    then exists (select 1 from public.development_charges r    where r.id = p_entity_id)
       when 'registration_charges'   then exists (select 1 from public.registration_charges r   where r.id = p_entity_id)
       when 'land_registrations'     then exists (select 1 from public.land_registrations r     where r.id = p_entity_id)
       when 'bmr_properties'         then exists (select 1 from public.bmr_properties r         where r.id = p_entity_id)
       when 'ownership_history'      then exists (select 1 from public.ownership_history r      where r.id = p_entity_id)
       when 'bmr_documents'          then exists (select 1 from public.bmr_documents r          where r.id = p_entity_id)
       when 'customer_documents'     then exists (select 1 from public.customer_documents r     where r.id = p_entity_id)
       when 'nominees'               then exists (select 1 from public.nominees r               where r.id = p_entity_id)
       when 'customer_phone_numbers' then exists (select 1 from public.customer_phone_numbers r where r.id = p_entity_id)
       else false
     end

    -- BMR subjects (a customer timeline covers every BMR of the customer).
    union select id from child_bmrs
    -- The BMR whose own events belong to a child record's timeline.
    union select bmr_id from own_bmr where bmr_id is not null

    -- BMR-centred child events.
    union select x.id from public.payments x
      where p_entity_type in ('bmr_accounts', 'customers')
        and x.bmr_id in (select id from child_bmrs)
    union select x.id from public.refunds x
      where p_entity_type in ('bmr_accounts', 'customers')
        and x.bmr_id in (select id from child_bmrs)
    union select x.id from public.development_charges x
      where p_entity_type in ('bmr_accounts', 'customers')
        and x.bmr_id in (select id from child_bmrs)
    union select x.id from public.registration_charges x
      where p_entity_type in ('bmr_accounts', 'customers')
        and x.bmr_id in (select id from child_bmrs)
    union select x.id from public.bmr_properties x
      where p_entity_type in ('bmr_accounts', 'customers')
        and x.bmr_id in (select id from child_bmrs)
    union select x.id from public.ownership_history x
      where p_entity_type in ('bmr_accounts', 'customers')
        and x.bmr_id in (select id from child_bmrs)
    union select x.id from public.bmr_documents x
      where p_entity_type in ('bmr_accounts', 'customers')
        and x.bmr_id in (select id from child_bmrs)
    union select x.id from public.land_registrations x
      where p_entity_type in ('bmr_accounts', 'customers')
        and x.bmr_id in (select id from child_bmrs)

    -- Plot events: the plot link holds the booking trace.
    union select x.id from public.bmr_properties x
      where p_entity_type = 'properties' and x.property_id = p_entity_id

    -- Payment events: the refunds recorded against this payment.
    union select x.id from public.refunds x
      where p_entity_type = 'payments' and x.payment_id = p_entity_id

    -- Land registration events: its per-plot land identifiers.
    union select x.id from public.land_registration_plots x
      where p_entity_type = 'land_registrations' and x.land_registration_id = p_entity_id

    -- Customer-centred child events.
    union select x.id from public.nominees x
      where p_entity_type = 'customers' and x.customer_id = p_entity_id
    union select x.id from public.customer_phone_numbers x
      where p_entity_type = 'customers' and x.customer_id = p_entity_id
    union select x.id from public.customer_documents x
      where p_entity_type = 'customers' and x.customer_id = p_entity_id

    -- Parent of a customer-level child record.
    union select x.customer_id from public.nominees x
      where p_entity_type = 'nominees' and x.id = p_entity_id
    union select x.customer_id from public.customer_phone_numbers x
      where p_entity_type = 'customer_phone_numbers' and x.id = p_entity_id
    union select x.customer_id from public.customer_documents x
      where p_entity_type = 'customer_documents' and x.id = p_entity_id
  )
  -- 00072 FIX: qualified reference to the CTE column. In 00071 the bare
  -- `select entity_id from scope` resolved as the OUTER l.entity_id (the scope
  -- column was named p_entity_id), turning the filter into a tautology and
  -- leaking unrelated company-visible audit rows into every timeline.
  select l.*
    from public.audit_logs l
   where l.entity_id in (select s.entity_id from scope s)
   order by l.created_at desc, l.id desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

revoke all on function public.record_activity(text, uuid, int, int) from public, anon;
grant execute on function public.record_activity(text, uuid, int, int) to authenticated;
-- ---------------------------------------------------------------------------
-- Post-conditions — refuse to ship an un-scoped or re-broken timeline read.
-- ---------------------------------------------------------------------------
do $$
declare
  v_overloads int;
  v_src       text;
  v_policies  int;
  v_readable  boolean;
begin
  -- Exactly ONE overload of the RPC (the fixed one), STABLE + SECURITY INVOKER.
  select count(*) into v_overloads from pg_proc where proname = 'record_activity';
  if v_overloads <> 1 then
    raise exception 'activity-scope: expected exactly 1 record_activity overload, found %', v_overloads;
  end if;

  if exists (
    select 1 from pg_proc
     where proname = 'record_activity'
       and (provolatile <> 's' or prosecdef or proretset = false)
  ) then
    raise exception 'activity-scope: record_activity must be STABLE, SECURITY INVOKER, setof audit_logs';
  end if;

  v_src := (select prosrc from pg_proc where proname = 'record_activity');
  -- The fix is in place ...
  if position('select s.entity_id from scope s' in v_src) = 0 then
    raise exception 'activity-scope: record_activity is missing the qualified scope reference';
  end if;
  -- ... and the buggy correlated pattern is gone.
  if position('in (select entity_id from scope)' in v_src) > 0 then
    raise exception 'activity-scope: record_activity still contains the unqualified scope reference';
  end if;

  -- Execution boundary unchanged: authenticated only.
  select has_function_privilege('authenticated', 'public.record_activity(text,uuid,int,int)', 'EXECUTE')
    into v_readable;
  if not coalesce(v_readable, false) then
    raise exception 'activity-scope: record_activity is not executable by authenticated';
  end if;
  if has_function_privilege('anon', 'public.record_activity(text,uuid,int,int)', 'EXECUTE') then
    raise exception 'activity-scope: record_activity must stay non-executable by anon';
  end if;

  -- Company visibility rules untouched: still exactly ONE SELECT policy on
  -- audit_logs and no direct write privilege (light regression guard only —
  -- the full activity boundary is owned by 00071).
  select count(*) into v_policies
    from pg_policies
   where schemaname = 'public' and tablename = 'audit_logs';
  if v_policies <> 1 then
    raise exception 'activity-scope: expected exactly 1 audit_logs policy, found %', v_policies;
  end if;
  if has_table_privilege('authenticated', 'public.audit_logs', 'INSERT')
     or has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE')
     or has_table_privilege('authenticated', 'public.audit_logs', 'DELETE') then
    raise exception 'activity-scope: authenticated still holds a direct audit_logs write privilege';
  end if;

  -- Fail-closed control: a non-existent record id resolves to an empty
  -- timeline (read-only probe; safe under any role, RLS included).
  if exists (select 1 from public.record_activity('customers', gen_random_uuid())) then
    raise exception 'activity-scope: a non-existent record id must yield an empty timeline';
  end if;

  raise notice 'activity-scope: record_activity timelines are strictly record-scoped (Batch 4W fix)';
end $$;
