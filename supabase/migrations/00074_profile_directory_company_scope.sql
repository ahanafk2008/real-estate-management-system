-- ============================================================================
-- 00074: v_profile_directory is company-scoped (Batch 4X).
--
-- DEFECT (found by the 4X browser verification of a brand-new signup):
--   00052 replaced the permissive `profiles_select_own_or_directory`
--   (`using (true)`) policy with `profiles_select_own` (`id = auth.uid()`) and
--   moved directory reads behind a VIEW:
--
--     create view public.v_profile_directory as
--       select id, full_name, role, is_active from profiles;
--
--   That view is owned by the migration role and has NO `security_invoker`
--   option, so it is a DEFINER-rights view: `profiles` RLS
--   (relrowsecurity = true) is bypassed entirely and the view's own WHERE
--   clause — there is none — is the whole boundary. Grant SELECT to
--   `authenticated` therefore exposed EVERY profile on the platform, across
--   every company, to ANY signed-in user.
--
--   Live reproduction (dev stack, before this migration): a freshly
--   registered account with company_id IS NULL — which after 00073 is what
--   every new signup is — opened /settings and saw eight profile names
--   belonging to other companies. `profiles` RLS was correct the whole time;
--   the definer view was the leak.
--
-- FIX (narrowing only — nothing is widened, no RLS is touched):
--   Redefine the view so its own predicate is the boundary, exactly like the
--   SECURITY DEFINER helpers from 00066/00068:
--
--     * the caller's OWN row is always visible (the app resolves its own
--       profile and audit entries);
--     * a CALLER-SUPPLIED company is never consulted: membership comes only
--       from public.current_company_id(), i.e. the caller's own profile row;
--     * other rows are visible only when they carry the SAME non-null
--       company_id AND the caller is an ACTIVE member of that company, so an
--       inactive member reads nothing and a company-less user reads nothing
--       but their own row;
--     * the column list (id, full_name, role, is_active) is unchanged, so
--       lib/repositories/profile.repository.ts and lib/activity-display.ts
--       keep working inside their own company.
--
--   Effect: platform-wide profile enumeration is gone; the in-company member
--   list (settings) and in-company audit actor-name resolution (Activity)
--   keep working. Cross-company exposure is impossible.
--
-- Unchanged: profiles RLS (`profiles_select_own`, `profiles_update_self`),
-- the phone/date-of-birth PII contract from 00052, the 00053 DML revocations,
-- every 00066-00073 predicate, and the MFA/role lifecycle.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Company-scoped directory. Same columns, same name; the predicate is now
--    explicit because the view runs with the owner's privileges.
-- ---------------------------------------------------------------------------
create or replace view public.v_profile_directory as
select
  p.id,
  p.full_name,
  p.role,
  p.is_active
from public.profiles p
where p.id = auth.uid()
   or (
     p.company_id is not null
     and p.company_id = public.current_company_id()
     and exists (
       select 1
         from public.profiles me
        where me.id = auth.uid()
          and me.is_active
          and me.company_id = p.company_id
     )
   );

comment on view public.v_profile_directory is
  'Company-scoped profile directory (00074). Own row always visible; other rows only within the caller''s own company and only while the caller is an ACTIVE member of it. Definer-rights view, so this predicate IS the boundary.';

-- ---------------------------------------------------------------------------
-- 2. Re-affirm the surface: authenticated may read the directory; anon may
--    read nothing (00052/00053 contract, restated so the narrowing cannot be
--    undone by a later blanket GRANT losing track of it).
-- ---------------------------------------------------------------------------
revoke all on public.v_profile_directory from anon;
revoke insert, update, delete, truncate, references, trigger
  on public.v_profile_directory from authenticated, anon;
grant select on public.v_profile_directory to authenticated;
