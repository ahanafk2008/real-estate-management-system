-- 00043: Phase 2B-1 — close the profiles role/is_active self-escalation hole.
--
-- PROBLEM (proved in the Phase 2B investigation):
--   * profiles_update_self (`for update using (id = auth.uid()) with check
--     (id = auth.uid())`, introduced in 00022) lets ANY authenticated user
--     update their OWN profiles row.
--   * Nothing prevented a STAFF user from executing
--         UPDATE profiles SET role = 'ADMIN' WHERE id = auth.uid();
--     or from flipping their own is_active — i.e. STAFF/self privilege
--     escalation.
--
-- FIX (smallest DB-level change):
--   A column-aware BEFORE UPDATE guard trigger that rejects role/is_active
--   changes unless the ACTUAL authenticated actor, identified by auth.uid(),
--   is an active ADMIN (public.is_admin()). Harmless self-edits (full_name,
--   phone, recovery_email, ...) never touch role/is_active and keep working;
--   writes that leave role/is_active unchanged are always allowed.
--
-- WHY A TRIGGER AND NOT AN RLS POLICY:
--   RLS policies can only evaluate the NEW row (WITH CHECK); they cannot
--   compare OLD vs NEW column values. "Allow self-edits except role/is_active
--   unless the actor is an ADMIN" is therefore not expressible as a
--   permissive policy, so a BEFORE UPDATE trigger is the minimal correct
--   mechanism. The trigger is declared `before update of role, is_active`,
--   so harmless profile updates do not even fire it.
--
-- ACTOR / CHANNELS:
--   * RLS-governed sessions (PostgREST `authenticated`) are guarded by
--     is_admin() on auth.uid(). STAFF are rejected; ADMIN actors may change
--     role/is_active on any row the current RLS policies let them write.
--   * Trusted infrastructure (superusers — the table owner on Supabase —
--     BYPASSRLS roles such as service_role, and the table's owner) may change
--     role/is_active. These channels already hold unrestricted power over the
--     table (they could drop this trigger); rejecting them would break
--     legitimate SQL-editor / service-role profile administration without
--     adding protection. The guard's purpose is closing SELF-SERVICE
--     escalation through the unprivileged API channel.
--   * SECURITY DEFINER onboarding (public.handle_new_user from 00026) is
--     unaffected: it performs an INSERT only, and this guard is UPDATE-only.
--
-- SECURITY NOTE:
--   The guard identifies the actor through auth.uid() — the session's JWT
--   subject — never through the row being modified and never through a
--   SECURITY DEFINER function simply owning the profiles table. public.is_admin()
--   is SECURITY DEFINER but still binds to auth.uid(), so table ownership
--   can never make a non-ADMIN session appear to be an ADMIN. pg_trigger_depth()
--   is deliberately not used.

create or replace function public.profiles_role_is_active_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
declare
  v_privileged boolean;
begin
  -- Fast path: neither protected column actually changes. Preserves all
  -- harmless self-edits (full_name, phone, recovery_email, ...) and no-op
  -- writes.
  if new.role is not distinct from old.role
     and new.is_active is not distinct from old.is_active then
    return new;
  end if;

  -- Trusted infrastructure bypass: superusers, BYPASSRLS roles (service_role
  -- on Supabase) and the table's owner. These can already do anything to the
  -- table; gating them here would only break legitimate administration.
  select (p.rolsuper
          or p.rolbypassrls
          or p.oid = (select c.relowner
                        from pg_catalog.pg_class c
                       where c.oid = 'public.profiles'::pg_catalog.regclass))
    into v_privileged
    from pg_catalog.pg_roles p
   where p.rolname = current_user;

  if coalesce(v_privileged, false) then
    return new;
  end if;

  -- Only RLS-governed sessions remain: the ACTOR (auth.uid()) must be an
  -- active ADMIN. is_admin() never consults the row being modified.
  if public.is_admin() then
    return new;
  end if;

  raise exception 'profiles: only an active ADMIN may change role or is_active';
end $$;

-- Defensive re-application: deterministic and safe to run repeatedly through
-- the project migration mechanism.
drop trigger if exists trg_profiles_role_is_active_guard on public.profiles;
create trigger trg_profiles_role_is_active_guard
  before update of role, is_active on public.profiles
  for each row execute function public.profiles_role_is_active_guard();