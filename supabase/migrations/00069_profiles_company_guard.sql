-- ============================================================================
-- 00069: company membership is not self-assignable (Batch 4S).
--
-- PROBLEM (found while verifying the Batch 4S boundary against the live code):
--   00066 added profiles.company_id, and the existing column-aware guard
--   (00043, extended by 00063) protects role / is_active / mfa_enrolled_at —
--   but NOT company_id. The profile write path is profiles_update_self
--   (00022):  `using (id = auth.uid()) with check (id = auth.uid())`.
--   Nothing else constrains the columns of that UPDATE, so any authenticated
--   user could reach the company boundary directly through PostgREST:
--
--     PATCH /rest/v1/profiles?id=eq.<self>
--     { "company_id": "<another company's uuid>" }
--
--   current_company_id() would then resolve to the OTHER company and the
--   00068 read predicates would hand over that company's entire business
--   data set. Success criterion 12 (a direct PostgREST attack must not bypass
--   company isolation) would fail.
--
-- FIX (smallest change; extends the existing guard, no redesign):
--   company_id joins the protected column set of the very same column-aware
--   BEFORE UPDATE trigger. All 00063 logic is preserved VERBATIM:
--     * the fast path grows one column;
--     * the trusted-infrastructure bypass (superuser / BYPASSRLS / service_role
--       / table owner — i.e. migrations, the service-role client and SQL
--       administration) is unchanged and is the intended channel for company
--       provisioning;
--     * mfa_enrolled_at handling is unchanged;
--     * the role/is_active rule is unchanged, and its EXCEPTION MESSAGE is kept
--       character-for-character because existing regression suites
--       (mfa_enrolled_at_guard_test.sql, payments_direct_write_guard_test.sql)
--       match on it.
--
--   Net effect: only an active ADMIN actor (or trusted infrastructure) may
--   change a profile's company — exactly the same bar as changing role. This
--   RESTRICTS; it grants nobody anything.
--
-- Follow-up (Batch 4T): membership assignment for new signups (the signup
-- lifecycle cannot yet decide a user's company — see 00066) and moving a
-- member BETWEEN companies should be an operator/service-role action; today an
-- active ADMIN can still change a company_id, which is the same trust level
-- this project already accepts for role changes.
-- ============================================================================

create or replace function public.profiles_role_is_active_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
declare
  v_privileged boolean;
begin
  -- Fast path: no protected column actually changes. Preserves all
  -- harmless self-edits (full_name, phone, recovery_email, ...) and no-op
  -- writes (including `set company_id = company_id`).
  if new.role is not distinct from old.role
     and new.is_active is not distinct from old.is_active
     and new.mfa_enrolled_at is not distinct from old.mfa_enrolled_at
     and new.company_id is not distinct from old.company_id then
    return new;
  end if;

  -- Trusted infrastructure bypass: superusers, BYPASSRLS roles (service_role
  -- on Supabase) and the table's owner. These can already do anything to the
  -- table; gating them here would only break legitimate administration, the
  -- server-side MFA flows and migration-time company provisioning (00066).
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

  -- mfa_enrolled_at is server-maintained (00063). Only the trusted
  -- infrastructure channel above may write it — there is deliberately no
  -- ADMIN-actor exemption (the marker must track GoTrue factor state).
  if new.mfa_enrolled_at is not distinct from old.mfa_enrolled_at then
    -- Marker unchanged: the 00043 rule applies unchanged — the ACTOR
    -- (auth.uid()) must be an active ADMIN. is_admin() never consults the row
    -- being modified. Batch 4S adds company_id to this same protected set.
    if public.is_admin() then
      return new;
    end if;

    raise exception 'profiles: only an active ADMIN may change role or is_active';
  end if;

  raise exception 'profiles: mfa_enrolled_at is server-maintained and may only be written by trusted infrastructure';
end $$;

drop trigger if exists trg_profiles_role_is_active_guard on public.profiles;
create trigger trg_profiles_role_is_active_guard
  before update of role, is_active, mfa_enrolled_at, company_id on public.profiles
  for each row execute function public.profiles_role_is_active_guard();
