-- ============================================================================
-- 00071: permanent company activity history (Batch 4U).
--
-- Turns the existing immutable audit trail into the COMPANY ACTIVITY system the
-- client requires, by EXTENDING the existing architecture — no second audit
-- table, no parallel write path, no duplicated identity source:
--
--   audit_logs (one immutable source)
--     |- write_audit()          actor bound to auth.uid(), now company-stamped
--     |- audit_row_change()     deferred change trigger for master data
--     |- record_activity()      RLS-scoped related-record timeline read
--     |- RLS: company-scoped SELECT, RPC-only INSERT (no spoofable path)
--
-- What changes, and why (Batch 4R section 11 classification "C", the Activity
-- batch):
--
-- 1. COMPANY SCOPE. 00067 deliberately left audit visibility owner-scoped
--    ("company-scoping audit visibility belongs to the Activity batch"). A
--    nullable company_id is added and stamped by write_audit() from the actor's
--    active company (public.current_company_id(), fail-closed). Existing rows
--    are backfilled from their owner's company. NULL stays possible and stays
--    FAIL-CLOSED: such a row is visible only to its owner (owner_id), never to a
--    company — exactly the NULL semantics 4S/4T use on the business tables.
--
-- 2. VISIBILITY. audit_logs_select_own (00022) is replaced by a company-scoped
--    SELECT policy: owner_id = auth.uid() OR company_id = current_company_id().
--    A STAFF member therefore sees the activity of the company records they can
--    open, while Company A can never see Company B's activity. The ADMIN-only
--    /audit-logs page keeps its role gate; the company feed is the new
--    ADMIN /activity page.
--
-- 3. SPOOFING / TAMPERING. The direct INSERT grant + policy on audit_logs
--    (00013/00016/00022: grant insert to authenticated, insert_own WITH CHECK)
--    let an authenticated user fabricate an audit row naming ANOTHER user as
--    actor (actor_id is a plain FK — RLS only constrained owner_id). That is
--    incompatible with a company feed. INSERT is therefore revoked and the
--    insert policy dropped: the ONLY write path is write_audit() (SECURITY
--    DEFINER, actor must equal auth.uid()). UPDATE and DELETE were already
--    impossible (no policy + trg_audit_logs_immutable) and stay that way; the
--    privileges are revoked too and the wiring is asserted at the end.
--
-- 4. AUTOMATIC RECORDING FOR MASTER DATA. Every financial / lifecycle /
--    destructive RPC already writes its own (richer) audit entry inside its
--    transaction. The master-data tables had NO audit at all — a customer or a
--    plot could be created or edited with nothing recorded. A generic deferred
--    AFTER trigger now delegates such changes to the SAME write_audit():
--      * actor    = auth.uid()  (never client-supplied, never spoofable)
--      * company  = stamped by write_audit()
--      * action   = CREATE / UPDATE / DELETE (soft delete) / RESTORE
--      * values   = only the business columns that actually changed
--      * summary  = a readable sentence ("Updated customer Karim Ahmed")
--    Duplicate-free by construction: the trigger is DEFERRABLE INITIALLY
--    DEFERRED, so it runs at the END of the transaction — after an RPC that owns
--    the write path has written its richer entry — and then skips the row
--    because that entry already exists (now() is the transaction timestamp, so
--    the probe is transaction-scoped and deterministic).
--    Session-less writes (migrations, seeds, service role, pgbench fixtures —
--    auth.uid() IS NULL) are NOT audited: there is no actor to attribute them
--    to, and write_audit() would reject a NULL/foreign actor. The trigger does
--    NOT swallow errors either: if the entry cannot be written the business
--    statement rolls back with it, so no unaudited change can be committed
--    through the normal path.
--
-- 5. RECORD TIMELINES. public.record_activity(entity_type, entity_id, ...)
--    resolves the record's related-entity graph (a BMR timeline includes its
--    payments/installments/charges/plots/documents/ownership/registrations; a
--    customer timeline includes its BMRs, and so on) and returns the audit rows
--    for that set, newest first. SECURITY INVOKER on purpose: both the graph
--    resolution AND the audit read stay under the caller's RLS, so it can only
--    return activity the caller may see — including the record itself, which is
--    gated by an RLS-filtered existence check (a foreign or non-existent id
--    yields an EMPTY timeline).
--
-- Deliberately NOT changed: the ownership model, the company model, MFA, the
-- role lifecycle, the destructive-permission rules (require_admin() walls), the
-- audit_logs immutability trigger, and every financial invariant.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Company scope on the audit trail.
--
-- Nullable by design (mirrors 00067): a company-less session's own rows must
-- stay writable/readable for that owner, and NULL is fail-closed for everyone
-- else because `company_id = current_company_id()` is NULL (not true).
-- ---------------------------------------------------------------------------
alter table public.audit_logs
  add column if not exists company_id uuid references public.organizations(id) on delete restrict;

-- Backfill: an audit row belongs to the company of the profile that owned it
-- (owner_id is bound to auth.uid() by write_audit, so it IS the acting user).
-- Rows whose owner has no company keep NULL (owner-only visibility).
update public.audit_logs a
   set company_id = p.company_id
  from public.profiles p
 where p.id = a.owner_id
   and a.company_id is null
   and p.company_id is not null;

create index if not exists idx_audit_company_created
  on public.audit_logs (company_id, created_at desc);
create index if not exists idx_audit_company_entity
  on public.audit_logs (company_id, entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- 2. write_audit(): identical signature, identical actor binding; the row is
--    now additionally stamped with the actor's active company.
-- ---------------------------------------------------------------------------
create or replace function public.write_audit(
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_summary text default null,
  p_old_values jsonb default null,
  p_new_values jsonb default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_session uuid;
  v_company uuid;
begin
  v_session := auth.uid();
  if v_session is null or p_actor_id is distinct from v_session then
    raise exception 'write_audit: actor must equal the authenticated session (auth.uid())';
  end if;

  -- The company in whose scope the action was performed. current_company_id()
  -- is NULL for an inactive or company-less session; the row then stays
  -- owner-visible only (fail-closed) and can never leak into a company feed.
  v_company := public.current_company_id();

  insert into public.audit_logs
    (actor_id, owner_id, company_id, action, entity_type, entity_id, summary, old_values, new_values)
  values
    (p_actor_id, v_session, v_company, p_action, p_entity_type, p_entity_id, p_summary, p_old_values, p_new_values);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Visibility + spoofing closure on audit_logs.
-- ---------------------------------------------------------------------------
drop policy if exists audit_logs_select_own on public.audit_logs;
drop policy if exists audit_logs_select_admin on public.audit_logs;
create policy audit_logs_select_company on public.audit_logs
  for select using (
    owner_id = auth.uid()
    or (company_id is not null and company_id = public.current_company_id())
  );

-- The write path is write_audit() only: no client INSERT (which could name
-- another user as actor), no UPDATE/DELETE (immutable history).
drop policy if exists audit_logs_insert_own on public.audit_logs;
drop policy if exists audit_logs_insert_staff on public.audit_logs;
revoke insert, update, delete, truncate on public.audit_logs from authenticated;
revoke insert, update, delete, truncate on public.audit_logs from anon;
-- ---------------------------------------------------------------------------
-- 4. Master-data change audit: readable labels + value diffs.
--    Pure helpers — no dynamic SQL and no column references (the row is
--    inspected as jsonb), so schema drift can never break the trigger.
-- ---------------------------------------------------------------------------

-- Human noun for the affected record ("customer", "plot", ...).
create or replace function public.audit_entity_noun(p_table text) returns text
language sql immutable as $$
  select case p_table
    when 'customers'              then 'customer'
    when 'projects'               then 'project'
    when 'properties'             then 'plot'
    when 'bmr_accounts'           then 'BMR'
    when 'land_registrations'     then 'land registration'
    when 'nominees'               then 'nominee'
    when 'customer_phone_numbers' then 'phone number'
    when 'customer_documents'     then 'document'
    when 'bmr_documents'          then 'document'
    else replace(p_table, '_', ' ')
  end
$$;

-- Display name of the affected record, taken from the row itself.
create or replace function public.audit_entity_name(p_table text, p_row jsonb) returns text
language sql immutable as $$
  select case p_table
    when 'customers'              then p_row ->> 'full_name'
    when 'projects'               then p_row ->> 'name'
    when 'properties'             then nullif('plot ' || coalesce(p_row ->> 'plot_number', ''), 'plot ')
    when 'bmr_accounts'           then nullif('BMR ' || coalesce(p_row ->> 'bmr_number', ''), 'BMR ')
    when 'land_registrations'     then p_row ->> 'deed_number'
    when 'nominees'               then p_row ->> 'full_name'
    when 'customer_phone_numbers' then p_row ->> 'phone_number'
    when 'customer_documents'     then p_row ->> 'original_filename'
    when 'bmr_documents'          then p_row ->> 'original_filename'
    else null
  end
$$;

-- Technical / noisy columns that must never surface as a "change" in the UI:
-- bookkeeping timestamps, ownership plumbing, storage plumbing, the map
-- geometry blob, and the document version marker (the document's own version
-- number already tells that story).
create or replace function public.audit_ignored_columns(p_table text) returns text[]
language sql immutable as $$
  select case p_table
    when 'properties' then array[
      'id','created_at','updated_at','owner_id','company_id','deleted_by',
      'map_polygon','map_row','map_col']
    when 'customer_documents' then array[
      'id','created_at','updated_at','owner_id','company_id','deleted_by',
      'storage_key','file_size_bytes','mime_type','is_current','uploaded_by']
    when 'bmr_documents' then array[
      'id','created_at','updated_at','owner_id','company_id','deleted_by',
      'storage_key','file_size_bytes','mime_type','is_current','uploaded_by']
    when 'land_registrations' then array[
      'id','created_at','updated_at','owner_id','company_id','deleted_by',
      'registered_by','document_storage_key','document_file_size','document_mime_type']
    else array['id','created_at','updated_at','owner_id','company_id','deleted_by']
  end
$$;

revoke all on function public.audit_entity_noun(text) from public, anon, authenticated;
revoke all on function public.audit_entity_name(text, jsonb) from public, anon, authenticated;
revoke all on function public.audit_ignored_columns(text) from public, anon, authenticated;
-- ---------------------------------------------------------------------------
-- 5. The deferred master-data change trigger.
--
--    AFTER INSERT OR UPDATE OR DELETE, DEFERRABLE INITIALLY DEFERRED, FOR EACH
--    ROW: it fires at transaction end, after the RPC that owns a given write
--    path has written its own (richer) audit entry; the existence probe below
--    then leaves that entry as the single history record of the transaction.
-- ---------------------------------------------------------------------------
create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_actor       uuid;
  v_entity_id   uuid;
  v_row         jsonb;
  v_action      text;
  v_summary     text;
  v_old         jsonb;
  v_new         jsonb;
  v_ignored     text[];
  v_noun        text;
  v_name        text;
  v_deleted_old text;
  v_deleted_new text;
begin
  -- Trusted infrastructure (migrations, seeds, service role, pgbench fixtures)
  -- has no bound session, so there is no actor to attribute a change to;
  -- write_audit() rejects a NULL/foreign actor, and inventing one is never an
  -- option. Skipping keeps operator tooling working without fake attribution.
  v_actor := auth.uid();
  if v_actor is null then
    return null;
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_actor) then
    return null;
  end if;

  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
  else
    v_row := to_jsonb(new);
  end if;
  v_entity_id := nullif(v_row ->> 'id', '')::uuid;
  if v_entity_id is null then
    return null;
  end if;

  -- This transaction already recorded this exact entity: an RPC owns the write
  -- path and its summary is richer than anything a generic trigger could say.
  -- now() is the transaction timestamp, so this probe can only match entries
  -- written by this same transaction.
  if exists (
    select 1
      from public.audit_logs l
     where l.entity_type = tg_table_name
       and l.entity_id = v_entity_id
       and l.created_at = now()
  ) then
    return null;
  end if;

  v_ignored := public.audit_ignored_columns(tg_table_name);
  v_noun    := public.audit_entity_noun(tg_table_name);
  v_name    := public.audit_entity_name(tg_table_name, v_row);

  if tg_op = 'INSERT' then
    v_action  := 'CREATE';
    v_old     := null;
    v_new     := v_row - v_ignored;
    v_summary := 'Added ' || v_noun
                 || case when coalesce(v_name, '') = '' then '' else ' ' || v_name end;

  elsif tg_op = 'UPDATE' then
    -- Only the columns that actually changed (and carry business meaning).
    select coalesce(jsonb_object_agg(o.key, o.value), '{}'::jsonb),
           coalesce(jsonb_object_agg(o.key, n.value), '{}'::jsonb)
      into v_old, v_new
      from jsonb_each(to_jsonb(old)) o
      join jsonb_each(to_jsonb(new)) n on n.key = o.key
     where not (o.key = any (v_ignored))
       and n.value is distinct from o.value;

    -- Technical-only UPDATE (no business column changed): nothing to record.
    if v_old = '{}'::jsonb then
      return null;
    end if;

    v_deleted_old := to_jsonb(old) ->> 'deleted_at';
    v_deleted_new := to_jsonb(new) ->> 'deleted_at';

    if v_deleted_old is null and v_deleted_new is not null then
      v_action  := 'DELETE';
      v_summary := 'Removed ' || v_noun
                   || case when coalesce(v_name, '') = '' then '' else ' ' || v_name end;
    elsif v_deleted_old is not null and v_deleted_new is null then
      v_action  := 'RESTORE';
      v_summary := 'Restored ' || v_noun
                   || case when coalesce(v_name, '') = '' then '' else ' ' || v_name end;
    else
      v_action  := 'UPDATE';
      v_summary := 'Updated ' || v_noun
                   || case when coalesce(v_name, '') = '' then '' else ' ' || v_name end;
    end if;

  else
    v_action  := 'DELETE';
    v_old     := v_row - v_ignored;
    v_new     := null;
    v_summary := 'Removed ' || v_noun
                 || case when coalesce(v_name, '') = '' then '' else ' ' || v_name end;
  end if;

  -- Same function, same actor binding, same immutability: no second audit path.
  perform public.write_audit(v_actor, v_action, tg_table_name, v_entity_id, v_summary, v_old, v_new);
  return null;
end $$;

revoke all on function public.audit_row_change() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'customers', 'projects', 'properties', 'bmr_accounts', 'land_registrations',
    'nominees', 'customer_phone_numbers', 'customer_documents', 'bmr_documents'
  ]
  loop
    execute format('drop trigger if exists trg_%s_audit_change on public.%I', t, t);
    execute format(
      'create constraint trigger trg_%s_audit_change after insert or update or delete on public.%I'
      || ' deferrable initially deferred for each row execute function public.audit_row_change()',
      t, t
    );
  end loop;
end $$;
-- ---------------------------------------------------------------------------
-- 6. Record timeline read: audit rows for a record AND its related records.
--
--    The entity graph lives here, in one place, next to the schema:
--      * customer   -> its BMRs -> those BMRs' payments, refunds, development
--                      and registration charges, plot links, ownership periods,
--                      documents and land registrations, plus the customer's
--                      own nominees / phone numbers / documents
--      * BMR        -> itself + the same child set (a BMR's own installments are
--                      recorded against the BMR id by the RPCs)
--      * payment    -> itself + its refunds + its BMR (the BMR's own events)
--      * refund     -> itself + its BMR
--      * plot       -> itself + its BMR links (link/unlink/booking money)
--      * land reg.  -> itself + its per-plot identifiers + its BMR
--      * child rows (installment, charge, plot link, ownership, document,
--        nominee, phone) -> itself + its parent (BMR or customer)
--
--    Every branch is an ordinary SELECT, so the caller's RLS applies twice:
--    once when the graph is resolved and once when audit_logs is read. A
--    cross-company or non-existent id therefore resolves to an EMPTY timeline.
-- ---------------------------------------------------------------------------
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
  scope as (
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
  select l.*
    from public.audit_logs l
   where l.entity_id in (select entity_id from scope)
   order by l.created_at desc, l.id desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

revoke all on function public.record_activity(text, uuid, int, int) from public, anon;
grant execute on function public.record_activity(text, uuid, int, int) to authenticated;
-- ---------------------------------------------------------------------------
-- 7. Post-conditions — refuse to ship a mis-wired history layer.
--    (Same convention as 00020/00066/00067: the migration aborts instead of
--    leaving a half-configured audit boundary behind.)
-- ---------------------------------------------------------------------------
do $$
declare
  v_policies int;
  v_triggers int;
  v_readable boolean;
begin
  -- Exactly ONE SELECT policy, company-scoped; no INSERT/UPDATE/DELETE policy.
  select count(*) into v_policies
    from pg_policies
   where schemaname = 'public' and tablename = 'audit_logs';
  if v_policies <> 1 then
    raise exception 'activity: expected exactly 1 audit_logs policy, found %', v_policies;
  end if;

  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'audit_logs'
       and policyname = 'audit_logs_select_company' and cmd = 'SELECT'
  ) then
    raise exception 'activity: audit_logs_select_company is missing';
  end if;

  -- Direct client writes to the trail are impossible.
  if has_table_privilege('authenticated', 'public.audit_logs', 'INSERT')
     or has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE')
     or has_table_privilege('authenticated', 'public.audit_logs', 'DELETE') then
    raise exception 'activity: authenticated still holds a direct audit_logs write privilege';
  end if;

  -- Immutability trigger intact.
  if not exists (
    select 1 from pg_trigger
     where tgname = 'trg_audit_logs_immutable' and not tgisinternal
  ) then
    raise exception 'activity: audit_logs immutability trigger is missing';
  end if;

  -- Every master-data table carries its deferred change trigger.
  select count(*) into v_triggers
    from pg_trigger
   where tgname in (
     'trg_customers_audit_change','trg_projects_audit_change','trg_properties_audit_change',
     'trg_bmr_accounts_audit_change','trg_land_registrations_audit_change','trg_nominees_audit_change',
     'trg_customer_phone_numbers_audit_change','trg_customer_documents_audit_change',
     'trg_bmr_documents_audit_change')
     and not tgisinternal and tgdeferrable and tginitdeferred;
  if v_triggers <> 9 then
    raise exception 'activity: expected 9 deferred audit triggers, found %', v_triggers;
  end if;

  -- The read path is callable by authenticated members (RLS still filters rows).
  select has_function_privilege('authenticated', 'public.record_activity(text,uuid,int,int)', 'EXECUTE')
    into v_readable;
  if not coalesce(v_readable, false) then
    raise exception 'activity: record_activity is not executable by authenticated';
  end if;

  raise notice 'activity: audit trail scoped, sealed and readable (Batch 4U)';
end $$;
