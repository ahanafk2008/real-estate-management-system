--
-- 5. SIGNUP -> COMPANY MEMBERSHIP (STEP 12)
--    handle_new_user() (00026/00062) now attaches a new STAFF profile to the
--    SOLE ACTIVE organization when exactly one exists (the current
--    single-company deployment). When zero or several active organizations
--    exist the profile stays company_id NULL — fail-closed, no client-supplied
--    company id is ever trusted, and no "give me company XYZ" path exists.
--    Future multi-company deployments therefore need an explicit invitation /
--    assignment flow rather than an automatic guess.
--
-- 6. RETIRED OWNERSHIP TRANSFER (HARD INVARIANT)
--    public.transfer_ownership keeps its require_admin() wall (it is never
--    called by the application) and additionally loses its EXECUTE grant
--    from anon/authenticated: the retired workflow is now unreachable
--    through the API surface, not merely unused.
--
-- 7. company_id NOT NULL (STEP 13): enforced for every APPLICATION write
--    path by the default-fill/fail-closed trigger (section 3) — a nullable
--    column can no longer receive NULL from authenticated code. The physical
--    NOT NULL constraint is deliberately NOT added: the SQL test harness and
--    seeds run as the superuser with no company context and legitimately
--    stage owner-scoped rows, and profiles.company_id must stay nullable for
--    the multi-company future (signup cannot guess between >1 companies).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. require_company_member — the normal-operation authorization gate.
--    Same anti-spoofing contract as require_admin: the actor is ALWAYS
--    auth.uid(); a caller-supplied p_actor_id may only echo it back.
-- ---------------------------------------------------------------------------
create or replace function public.require_company_member(p_actor_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_session uuid;
  v_actor uuid;
  r public.user_role;
  act boolean;
  v_company uuid;
begin
  v_session := auth.uid();
  if v_session is null then
    raise exception 'no authenticated session (auth.uid() is null); company operations require a signed-in member';
  end if;
  v_actor := coalesce(p_actor_id, v_session);
  if v_actor is distinct from v_session then
    raise exception 'actor % does not match the authenticated session % (auth.uid() is authoritative)', v_actor, v_session;
  end if;
  select role, is_active, company_id into r, act, v_company from public.profiles where id = v_actor;
  if r is null or not act then
    raise exception 'actor % is not an active staff member', v_actor;
  end if;
  if v_company is null then
    raise exception 'actor % is not a member of any company (company_id is null)', v_actor;
  end if;
  return v_actor;
end $$;

revoke all on function public.require_company_member(uuid) from public, anon;
grant execute on function public.require_company_member(uuid) to authenticated;

-- Shared trusted-infrastructure probe (superuser / BYPASSRLS / table owner),
-- same convention as the 00063/00067/00069 guards.
create or replace function public.is_trusted_infra(p_relid oid) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((
    select p.rolsuper
        or p.rolbypassrls
        or p.oid = (select c.relowner from pg_catalog.pg_class c where c.oid = p_relid)
    from pg_catalog.pg_roles p
   where p.rolname = current_user
  ), false)
$$;

revoke all on function public.is_trusted_infra(oid) from public, anon;
grant execute on function public.is_trusted_infra(oid) to authenticated;
