-- ============================================================================
-- 00066: shared company/organization foundation (Batch 4S).
--
-- Establishes the COMPANY BOUNDARY that converts the personal-ERP model
-- (migrations 00020-00030: every row owned by one profile via owner_id) into
-- a shared company system, per the confirmed client requirements:
--
--   * All STAFF and ADMIN users of the same company see the same customers,
--     BMRs, properties, payments, charges, settlements and land registrations.
--   * Different companies must remain perfectly isolated (zero cross access).
--   * The boundary is a real entity: organizations + explicit membership
--     (profiles.company_id) — never "everyone sees everything".
--
-- Model (the smallest production-safe company model; 4R §7.3):
--
--   organizations(id, name, is_active, created_at)
--   profiles.company_id uuid -> organizations(id)   [nullable during transition]
--
--   USER -> PROFILE -> COMPANY -> SHARED BUSINESS DATA
--
-- Role semantics stay on profiles.role (ADMIN/STAFF) — no membership table,
-- no multi-role membership. Membership administration (who joins which
-- company) is deliberately NOT automated here: new signups (00026/00062)
-- create a profile with company_id NULL. A NULL-company user is fail-closed:
-- it is NOT a member of any company and gets zero company data access
-- (see 00068's predicates). Company assignment for new users is documented
-- as the Batch 4T follow-up (signup/company-attachment flow).
--
-- Bootstrap: this migration runs ONCE against the live database, where all
-- existing business data is owned by the existing ADMIN profiles of the ONE
-- deployment company (verified against the dev database before writing this
-- migration: business rows are owned only by ADMIN profiles; the STAFF
-- account owns zero rows). Existing profiles are therefore assigned to the
-- single bootstrap company. On a FRESH production database (no profiles)
-- no company is created — the first company is provisioned by the operator
-- (privileged SQL / service role) or by the dev seed bootstrap.
--
-- This migration changes NO access behavior: RLS policy flips and the
-- owns_*() helper re-pointing happen in 00067/00068. Nothing here widens
-- what any role can read or write by itself.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. The company entity.
-- ---------------------------------------------------------------------------
create table if not exists public.organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.organizations enable row level security;

-- ---------------------------------------------------------------------------
-- 2. Explicit company membership on the profile.
--
-- Nullable by design: the signup lifecycle (00026/00062) cannot yet decide a
-- new user's company, and assigning one automatically would be an unsafe
-- assumption. NULL means "personal ERP member, no company" and is treated as
-- zero company access everywhere downstream.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists company_id uuid references public.organizations(id) on delete restrict;

create index if not exists idx_profiles_company on public.profiles(company_id);

-- ---------------------------------------------------------------------------
-- 3. Company boundary helpers (SECURITY DEFINER, mirroring 00023's pattern).
--
-- Identity is ALWAYS derived from auth.uid(). No helper accepts a
-- client-supplied user id, company id, role or owner id as authority.
-- The definer escape is required so RLS predicates can read profiles without
-- recursive RLS. Hardened exactly like 00013/00023: revoked from PUBLIC/anon,
-- granted to authenticated only.
-- ---------------------------------------------------------------------------

-- The authenticated, ACTIVE user's company. NULL when the session has no
-- active profile or the profile has no company (fail-closed).
create or replace function public.current_company_id() returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from public.profiles where id = auth.uid() and is_active
$$;

-- "Is the current user an active member of THIS company?" The argument is the
-- ROW's company, never a client-declared identity.
--
-- coalesce(): a company-less session (fresh signup) must yield FALSE, never
-- NULL. `p = NULL` is NULL and `true AND NULL` is NULL, which is "not true"
-- (safe for RLS) but is a trap for callers that read the boolean directly.
-- Strictly-false is the only correct answer for a boundary predicate.
create or replace function public.is_company_member(p_company_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    p_company_id is not null and p_company_id = public.current_company_id(),
    false)
$$;

-- Active company member holding the ADMIN role (profiles.role semantics are
-- unchanged). Reserved for the destructive-operation gate in the next
-- permission batch (4T); introduced now so the boundary helper triad is
-- complete and testable.
create or replace function public.is_company_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
     where id = auth.uid()
       and is_active
       and role = 'ADMIN'
       and company_id is not null
  )
$$;

-- ---------------------------------------------------------------------------
-- 4. organizations RLS: a member can see ONLY their own company's row.
-- No write policies: provisioning a company is a privileged operation
-- (service role / SQL editor) until the signup flow defines membership
-- assignment (Batch 4T).
-- ---------------------------------------------------------------------------
drop policy if exists organizations_select_member on public.organizations;
create policy organizations_select_member on public.organizations
  for select using (id = public.current_company_id());

revoke all on public.organizations from anon;
revoke insert, update, delete, truncate, references, trigger on public.organizations from authenticated;
grant select on public.organizations to authenticated;

revoke all on function public.current_company_id() from public, anon;
revoke all on function public.is_company_member(uuid) from public, anon;
revoke all on function public.is_company_admin() from public, anon;
grant execute on function public.current_company_id() to authenticated;
grant execute on function public.is_company_member(uuid) to authenticated;
grant execute on function public.is_company_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Bootstrap: assign every existing profile to the single bootstrap company.
--
-- Verified precondition (dev database, checked immediately before this batch):
--   * every business row is owned by an existing ADMIN profile;
--   * the deployment is ONE company (client-confirmed shared-company model);
--   * assigning every profile to that company therefore exposes nothing that
--     was not already visible to its owners.
-- Assertions follow the 00020 convention: refuse to ship a half-assigned
-- database; the migration aborts (transactionally) otherwise.
-- ---------------------------------------------------------------------------
do $$
declare
  v_org        uuid;
  v_profiles   int;
  v_unassigned int;
begin
  select count(*) into v_profiles from public.profiles;
  select count(*) into v_unassigned from public.profiles where company_id is null;

  if v_profiles = 0 then
    raise notice 'company bootstrap: no profiles yet (fresh database); no company created';
    return;
  end if;

  if v_unassigned = 0 then
    raise notice 'company bootstrap: every profile already has a company; nothing to do';
    return;
  end if;

  insert into public.organizations (name) values ('Main Company')
  returning id into v_org;

  if v_org is null then
    select id into v_org from public.organizations order by created_at limit 1;
  end if;

  update public.profiles set company_id = v_org where company_id is null;

  if exists (select 1 from public.profiles where company_id is null) then
    raise exception 'company bootstrap: profile company assignment incomplete; aborting';
  end if;

  raise notice 'company bootstrap: % profile(s) assigned to organization %', v_unassigned, v_org;
end $$;

