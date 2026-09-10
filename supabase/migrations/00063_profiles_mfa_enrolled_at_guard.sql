-- ---------------------------------------------------------------------------
-- 00063: Extend the profiles security guard (00043) to mfa_enrolled_at.
--
-- PROBLEM (audit finding — HIGH):
--   Migration 00061 added profiles.mfa_enrolled_at and documented it as
--   "server-maintained, NOT user editable", but nothing enforced it at the
--   database level for the RLS-governed channel. Any authenticated user with
--   a valid JWT could execute
--         UPDATE profiles SET mfa_enrolled_at = NULL WHERE id = auth.uid();
--   (or set it to anything) through PostgREST, defeating the app-side MFA
--   gating (proxy.ts routes on the marker; auth.ts requires it for ADMIN).
--
-- FIX (smallest DB-level change — extends 00043, no redesign):
--   The existing column-aware BEFORE UPDATE guard trigger
--   trg_profiles_role_is_active_guard gains a third protected column:
--   mfa_enrolled_at. The trigger is re-created with the extended column list
--   (the original was `before update of role, is_active`, which never fired
--   for marker-only writes).
--
-- ALLOWED / REJECTED CHANNELS for mfa_enrolled_at:
--   * service_role / BYPASSRLS / superuser / table owner: ALLOWED. This is the
--     trusted infrastructure channel the app already uses —
--     completeTotpEnrollment() (marker SET) and disableMfa() (marker CLEAR)
--     write the marker exclusively through the service-role client
--     (lib/server/mfa.ts, migration 00061). SQL-editor administration also
--     keeps working.
--   * Every other session — including an authenticated ADMIN acting through
--     the API — is REJECTED for marker changes. Unlike role/is_active there
--     is NO admin-actor exemption: the marker must follow GoTrue's factor
--     state, which only the server-side flows observe.
--
-- ROLE/IS_ACTIVE PROTECTION UNCHANGED:
--   The 00043 rule is preserved verbatim — marker-unchanged writes fall
--   through to exactly the old logic (harmless self-edits skip the trigger
--   entirely; role/is_active changes require an active ADMIN actor). The
--   original exception message is kept so existing regression suites
--   (payments/refund/financial direct-write guard tests) keep matching.
--
-- DETERMINISTIC / IDEMPOTENT:
--   create-or-replace function + drop/create trigger; safe to re-run through
--   the project migration mechanism.
-- ---------------------------------------------------------------------------

create or replace function public.profiles_role_is_active_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
declare
  v_privileged boolean;
begin
  -- Fast path: no protected column actually changes. Preserves all
  -- harmless self-edits (full_name, phone, recovery_email, ...) and no-op
  -- writes (including `set mfa_enrolled_at = mfa_enrolled_at`).
  if new.role is not distinct from old.role
     and new.is_active is not distinct from old.is_active
     and new.mfa_enrolled_at is not distinct from old.mfa_enrolled_at then
    return new;
  end if;

  -- Trusted infrastructure bypass: superusers, BYPASSRLS roles (service_role
  -- on Supabase) and the table's owner. These can already do anything to the
  -- table; gating them here would only break legitimate administration AND
  -- the server-side MFA flows (marker set/clear via the service-role client).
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

  -- NEW (00063): mfa_enrolled_at is server-maintained. Only the trusted
  -- infrastructure channel above may write it — there is deliberately no
  -- ADMIN-actor exemption (the marker must track GoTrue factor state).
  if new.mfa_enrolled_at is not distinct from old.mfa_enrolled_at then
    -- Marker unchanged: the 00043 role/is_active rule applies unchanged —
    -- the ACTOR (auth.uid()) must be an active ADMIN. is_admin() never
    -- consults the row being modified.
    if public.is_admin() then
      return new;
    end if;

    raise exception 'profiles: only an active ADMIN may change role or is_active';
  end if;

  raise exception 'profiles: mfa_enrolled_at is server-maintained and may only be written by trusted infrastructure';
end $$;

-- Defensive re-application: deterministic and safe to run repeatedly through
-- the project migration mechanism.
drop trigger if exists trg_profiles_role_is_active_guard on public.profiles;
create trigger trg_profiles_role_is_active_guard
  before update of role, is_active, mfa_enrolled_at on public.profiles
  for each row execute function public.profiles_role_is_active_guard();
