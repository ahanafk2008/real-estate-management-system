-- 00090: actor-binding repair for drifted databases + anon surface cleanup.
--
-- ROOT CAUSE
--   The secure bodies of require_admin()/write_audit() were edited into
--   00012/00024/00071 after some environments had already applied the
--   original insecure versions. CREATE OR REPLACE cannot change a function's
--   return type, so a database that already had write_audit() returning uuid
--   never received the void/company-stamped replacement. It therefore kept:
--     * require_admin(p_actor_id) trusting any caller-supplied ADMIN uuid
--       (with a hard-coded fallback uuid), and
--     * write_audit(p_actor_id, ...) accepting an arbitrary actor and
--       deriving company_id from that forged actor.
--   A fresh database built from the migration chain is already secure; this
--   forward migration makes an existing database converge with it.
--
--   It also removes the acts_* test-fixture helpers some test runs left in a
--   database. One of them (acts_set_session) sets request.jwt.claim.sub at
--   session scope and was EXECUTE-able by anon.
--
-- This migration is idempotent and does not touch data.

-- ---------------------------------------------------------------------------
-- 1. require_admin(): auth.uid() is authoritative; no fallback actor.
-- ---------------------------------------------------------------------------
create or replace function public.require_admin(p_actor_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session uuid;
  v_actor uuid;
  r public.user_role;
  act boolean;
begin
  v_session := auth.uid();
  if v_session is null then
    raise exception 'no authenticated session (auth.uid() is null); financial operations require a signed-in admin';
  end if;

  v_actor := coalesce(p_actor_id, v_session);
  if v_actor is distinct from v_session then
    raise exception 'actor % does not match the authenticated session % (auth.uid() is authoritative)', v_actor, v_session;
  end if;

  select role, is_active into r, act from public.profiles where id = v_actor;
  if r is null or not act then
    raise exception 'actor % is not an active staff member', v_actor;
  end if;
  if r <> 'ADMIN' then
    raise exception 'actor % does not have ADMIN role', v_actor;
  end if;

  return v_actor;
end $$;

-- ---------------------------------------------------------------------------
-- 2. write_audit(): recreate (return type uuid -> void) with actor binding
--    and company stamping, exactly matching 00024 + 00071.
-- ---------------------------------------------------------------------------
drop function if exists public.write_audit(uuid, text, text, uuid, text, jsonb, jsonb);

create function public.write_audit(
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_summary text default null,
  p_old_values jsonb default null,
  p_new_values jsonb default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session uuid;
  v_company uuid;
begin
  v_session := auth.uid();
  if v_session is null or p_actor_id is distinct from v_session then
    raise exception 'write_audit: actor must equal the authenticated session (auth.uid())';
  end if;

  -- current_company_id() is NULL for an inactive or company-less session; the
  -- row then stays owner-visible only (fail closed) and never enters a company
  -- feed.
  v_company := public.current_company_id();

  insert into public.audit_logs
    (actor_id, owner_id, company_id, action, entity_type, entity_id, summary, old_values, new_values)
  values
    (p_actor_id, v_session, v_company, p_action, p_entity_type, p_entity_id, p_summary, p_old_values, p_new_values);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Remove test-fixture helpers that are not part of the product schema.
--    (No application code references them; they are recreated by the test
--    fixtures when a test script actually needs them.)
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname like 'acts\_%' escape '\'
  loop
    execute format('drop function %s', r.sig);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. RPC surface: no SECURITY DEFINER function is callable by anon/PUBLIC,
--    except the pre-login invitation preview. Authenticated members keep
--    EXECUTE; service_role keeps EXECUTE for server-side maintenance.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prosecdef
       and p.proname <> 'get_staff_invitation_details'
       -- Supabase-owned helper functions cannot be re-granted by the
       -- migration role; leave them untouched.
       and pg_get_userbyid(p.proowner) not in ('supabase_admin', 'supabase_auth_admin')
  loop
    execute format('revoke all on function %s from public', r.sig);
    execute format('revoke all on function %s from anon', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
    execute format('grant execute on function %s to service_role', r.sig);
  end loop;
end $$;

comment on function public.require_admin(uuid) is
  '00090: actor is bound to auth.uid(); caller-supplied actor mismatches are rejected.';
comment on function public.write_audit(uuid, text, text, uuid, text, jsonb, jsonb) is
  '00090: audit actor is bound to auth.uid(); company is stamped from the session.';
