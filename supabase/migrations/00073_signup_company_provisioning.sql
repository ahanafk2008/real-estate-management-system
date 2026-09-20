-- ============================================================================
-- 00073: signup company provisioning — explicit bootstrap only (Batch 4X).
--
-- PROBLEM (Batch 4X onboarding audit — the last implicit trust path in the
-- company boundary):
--   00070 section 8 redefined handle_new_user() so that EVERY new signup is
--   attached to the deployment's SOLE ACTIVE organization:
--
--     select count(*) into v_count from public.organizations where is_active;
--     if v_count = 1 then ... company_id = v_org ...
--
--   That is an implicit, unvalidated membership path. A single-company
--   deployment is precisely what this product is today, so any stranger who
--   signs up — email/password and Google OAuth alike, because both end in the
--   same auth.users insert trigger — is handed a profile INSIDE the existing
--   company and, through the 00068 read predicates, that company's entire
--   business data set (customers, projects, properties, BMRs, payments, land
--   registrations, documents, activity). The new account proves nothing: no
--   invitation, no operator decision, not even a relationship to that company.
--   It merely exists while the active-organization count happens to be 1.
--
--   The live dev database shows the shape of the exposure: a single
--   'Main Company' exists and every signup account lands in it.
--
-- FIX (narrow; no company-architecture redesign, no RLS weakening):
--
--   1. handle_new_user() no longer consults organizations AT ALL. A signup
--      creates a profile with role STAFF, is_active true and company_id NULL.
--      Provider is irrelevant: email/password and OAuth are equally
--      fail-closed. A company-less profile is a member of nothing, so
--      current_company_id() returns NULL and every company predicate in
--      00066/00068/00070/00071/00072 stays false for it — zero access to any
--      existing company's records before membership exists.
--
--   2. The ONLY self-service membership path is the new
--      public.bootstrap_company(p_name text): an authenticated, active,
--      company-less user creates a BRAND-NEW company and becomes its initial
--      ADMIN, atomically, inside one SECURITY DEFINER transaction.
--
--      Why this satisfies the 4X bootstrap rule:
--        * identity is auth.uid() and nothing else — the function has NO actor
--          parameter, so there is no caller-supplied identity to forge;
--        * the caller supplies a NAME only. There is no company_id parameter,
--          so an existing company can never be selected or guessed: the id is
--          generated server-side by INSERT ... RETURNING, inside the same
--          transaction;
--        * the caller supplies no role. ADMIN is granted by the function
--          because the caller owns the company it just created — and that
--          company is EMPTY at that instant, so the elevation exposes no
--          pre-existing record to anybody;
--        * the caller must be company-less (company_id IS NULL), so the
--          function cannot be used to move between companies, to obtain a
--          second membership, or by a STAFF member of an existing company to
--          acquire ADMIN of their own;
--        * the caller's profile must exist and be ACTIVE.
--      The profile UPDATE inside the function runs as the function owner
--      (migration role = profiles table owner = trusted infrastructure), which
--      is the exact channel 00069 documents for company provisioning. A client
--      cannot issue that UPDATE: profiles_role_is_active_guard rejects
--      role/company_id changes from an authenticated session — and 00073
--      section 4 below TIGHTENS that guard so no client role whatsoever
--      (ADMIN included) can change a company_id, which 00069 had still
--      permitted for an active ADMIN (a one-statement cross-company pivot).
--
--   3. JOINING AN EXISTING COMPANY stays impossible from the browser and is
--      deliberately NOT implemented in this batch — there is no invitation
--      entity, no invite-accept RPC and no join_company() function anywhere in
--      the system. An invitation/join platform is a separate product surface,
--      documented as future work in tests/batch4x/REPORT.md. Until it ships,
--      membership in an EXISTING company is an operator/service-role action,
--      the same trusted-infrastructure channel 00066/00069 already rely on.
--
-- ---------------------------------------------------------------------------
-- 1. Signup creates a company-less STAFF profile (provider-agnostic,
--    fail-closed). organizations is never consulted.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- No implicit membership: a brand-new account belongs to no company. It has
  -- its own identity/profile and zero access to any company's records until an
  -- explicit, validated provisioning step grants membership — bootstrap_company()
  -- below for a company of its own, operator/service-role assignment for an
  -- existing one. role is hard-coded STAFF: it is never read from signup
  -- metadata, which the client controls. company_id is deliberately omitted
  -- (NULL); profiles has no column default that could supply one.
  insert into public.profiles (id, full_name, role, is_active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    'STAFF',
    true
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Bootstrap provenance: the AUDIT TRAIL, not a new column.
--
--    An earlier draft of this migration added `organizations.created_by` plus a
--    partial unique index on it, so that "one bootstrap per user" would be
--    enforced by an index. Both statements are DDL against
--    public.organizations, and on a real Supabase deployment that table is
--    owned by `supabase_admin` while migrations run as `postgres` (verified on
--    the live dev stack: organizations.tableowner = supabase_admin, whereas
--    profiles/audit_logs/deleted_records are owned by postgres). The ALTER
--    TABLE therefore aborts with "must be owner of table organizations" and
--    the CLI refuses to record 00073 — a deployment blocker, not a preference.
--
--    The permissions are NOT widened to work around it (no ownership transfer,
--    no superuser escalation, no change to the 00066 table). Instead the
--    invariant is enforced where it already holds without any new DDL:
--
--      * "one bootstrap per user" is enforced by the profile update itself.
--        The membership UPDATE is bounded by `company_id is null` and its row
--        count is asserted to be exactly 1; the loser of a race matches zero
--        rows and the whole transaction — company row included — rolls back.
--        A second call from a bootstrapped user fails the eligibility check
--        before the insert. See section 3.
--      * provenance is recorded in public.audit_logs
--        ('COMPANY_BOOTSTRAP', entity_type 'organizations', actor = creator,
--        company_id = the company just created), which is where every other
--        privileged operation in this system already records who did what.
--
--    Every pre-existing organization (the seeded 'Main Company',
--    operator/service-role provisioning) is completely unaffected.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 3. bootstrap_company(p_name text) — the ONLY self-service membership path.
--
--    An authenticated, ACTIVE, COMPANY-LESS user creates a brand-new company
--    and becomes its initial ADMIN. One atomic SECURITY DEFINER transaction.
--
--    SECURITY DEFINER is required because `authenticated` has SELECT-only on
--    organizations (00066) and profiles writes are owner-scoped (00022): the
--    provisioning must happen with the definer's rights. It is NOT a general
--    escalation hole, because:
--      * there is no actor parameter — the caller is auth.uid(), period;
--      * the caller passes a NAME, never a company_id (generated in-function
--        by INSERT ... RETURNING) and never a role (hard-coded ADMIN, and the
--        company is empty at that instant);
--      * the caller must be active and must not already belong to a company;
--      * the eligibility rules above allow a user only one bootstrap;
--      * the profiles anti-escalation trigger (00043/00063/00069) still stands
--        between every DIRECT client DML attempt and these columns — the
--        definer path is the documented trusted-infrastructure channel.
-- ---------------------------------------------------------------------------
create or replace function public.bootstrap_company(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_role public.user_role;
  v_active boolean;
  v_company uuid;
  v_name text;
  v_rows int;
begin
  -- Identity is the session, never a parameter.
  v_actor := auth.uid();
  if v_actor is null then
    raise exception 'bootstrap_company: no authenticated session; creating a company requires a signed-in user';
  end if;

  select role, is_active into v_role, v_active
    from public.profiles where id = v_actor;

  if v_role is null then
    raise exception 'bootstrap_company: no profile exists for the authenticated user';
  end if;
  if not v_active then
    raise exception 'bootstrap_company: inactive accounts cannot create a company';
  end if;

  -- Already a member of a company -> refuse. This is what makes the RPC an
  -- "own company" bootstrap and NOT a join/existing-company or move path.
  if exists (select 1 from public.profiles where id = v_actor and company_id is not null) then
    raise exception 'bootstrap_company: the caller already belongs to a company; membership in an existing company is an operator action, not self-service';
  end if;

  v_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_name is null then
    raise exception 'bootstrap_company: a company name is required';
  end if;
  if length(v_name) > 120 then
    raise exception 'bootstrap_company: company name must be at most 120 characters';
  end if;

  -- The id is minted HERE and returned only to this session: the browser can
  -- never name an existing company, and guessing an id is structurally
  -- impossible because the id does not exist before this statement.
  insert into public.organizations (name, is_active)
  values (v_name, true)
  returning id into v_company;

  -- Initial ADMIN of the company this user just created (empty at this
  -- instant). The guard trigger's privileged path applies because the definer
  -- is the table owner — the same channel 00066/00069 use for provisioning.
  update public.profiles
     set company_id = v_company,
         role = 'ADMIN',
         updated_at = now()
   where id = v_actor
     and company_id is null;   -- re-checked inside the statement itself
  get diagnostics v_rows = row_count;

  -- Concurrency guard: the eligibility pre-check above is a snapshot. The
  -- membership UPDATE below is bounded by `company_id is null`, which makes a
  -- SECOND bootstrap from the same user impossible — the loser of a race
  -- blocks on the profile row, re-evaluates the bound after the winner
  -- commits, matches zero rows and fails. This assertion makes the membership
  -- half equally strict: if another transaction claimed the profile first,
  -- nothing was updated and the whole bootstrap — company row included —
  -- rolls back, so no orphan company and no double promotion is possible.
  if v_rows <> 1 then
    raise exception 'bootstrap_company: membership assignment updated % rows, expected exactly 1 (the profile changed during the call)', v_rows;
  end if;

  -- Audit, in the new company's scope (the profile update above runs first, so
  -- current_company_id() resolves to the company just created).
  perform public.write_audit(
    v_actor,
    'COMPANY_BOOTSTRAP',
    'organizations',
    v_company,
    'Company created during onboarding; the creator became its initial ADMIN',
    null,
    jsonb_build_object('name', v_name, 'role', 'ADMIN')
  );

  return v_company;
end $$;

-- The RPC is a signed-in-user path only. Anonymous callers get nothing, and
-- paired with the organizations ACLs it is the sole membership mechanism.
revoke all on function public.bootstrap_company(text) from public;
revoke all on function public.bootstrap_company(text) from anon;
grant execute on function public.bootstrap_company(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3b. organizations stays write-closed to the API surface.
--    bootstrap_company() is SECURITY DEFINER; it is the only code path that
--    inserts a company. Direct PostgREST INSERT/UPDATE/DELETE remains revoked
--    (00066) so a client can never name its own company id or rename a
--    company it does not own.
-- ---------------------------------------------------------------------------
revoke insert, update, delete, truncate, references, trigger
  on public.organizations from authenticated;
revoke all on public.organizations from anon;

-- ---------------------------------------------------------------------------
-- 4. company membership becomes infrastructure-only for EVERY client role.
--
--    00069 put company_id under the anti-escalation guard, but its rule for a
--    non-privileged session was "the actor must be an active ADMIN" — the same
--    bar as role changes. That leaves exactly one direct-DML membership path:
--    an active ADMIN running
--
--        update public.profiles set company_id = <any company uuid>
--         where id = auth.uid();
--
--    which PostgREST accepts (profiles_update_self is id = auth.uid()) and
--    which moves the ADMIN — with every 00068 read predicate following — into
--    an arbitrary company. Batch 4X's requirement is stricter: "company
--    membership cannot be changed through direct client DML", and "a user may
--    join an existing company ONLY through a server-enforced mechanism". So
--    company_id joins mfa_enrolled_at as infrastructure-only: no ADMIN
--    exemption, no self-join, no self-move. Verified compatible with the
--    product: no application code writes role/company_id from a client
--    session (profile updates are full_name/phone only; mfa_enrolled_at goes
--    through the service-role client), and the regression suites only require
--    that company_id self-writes are DENIED.
--
--    Everything else is preserved verbatim from 00069 (which itself preserves
--    00043/00063): the fast path, the trusted-infrastructure bypass, the
--    mfa_enrolled_at message, the role/is_active ADMIN rule and its message.
--    The bootstrap_company() provisioning above is unaffected: it runs as the
--    table owner, the documented trusted-infrastructure channel.
-- ---------------------------------------------------------------------------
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
  -- on Supabase) and the table's owner (migrations, the service-role client,
  -- SQL administration, bootstrap_company()).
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

  -- 00073: membership is infrastructure-only. Raised before the mfa/role
  -- rules so a combined write is reported as the membership violation it is.
  if new.company_id is distinct from old.company_id then
    raise exception 'profiles: company membership is provisioned by trusted infrastructure and cannot be changed from a client session';
  end if;

  -- mfa_enrolled_at is server-maintained (00063). No ADMIN exemption.
  if new.mfa_enrolled_at is distinct from old.mfa_enrolled_at then
    raise exception 'profiles: mfa_enrolled_at is server-maintained and may only be written by trusted infrastructure';
  end if;

  -- role/is_active: unchanged 00043/00063 rule — the ACTOR (auth.uid()) must
  -- be an active ADMIN. This is the existing role lifecycle (promotion,
  -- deactivation) and it stays exactly as it is.
  if not public.is_admin() then
    raise exception 'profiles: only an active ADMIN may change role or is_active';
  end if;
  return new;
end $$;

drop trigger if exists trg_profiles_role_is_active_guard on public.profiles;
create trigger trg_profiles_role_is_active_guard
  before update of role, is_active, mfa_enrolled_at, company_id on public.profiles
  for each row execute function public.profiles_role_is_active_guard();

-- ---------------------------------------------------------------------------
-- 5. Deliberately unchanged (see the header): require_admin()/
--    require_company_member(), the destructive-operation boundary, MFA
--    handling and every 00068/00070/00071/00072 RLS predicate. This migration
--    only REMOVES implicit membership paths (signup auto-attach, ADMIN
--    self-join) and ADDS one explicit, validated bootstrap.
-- ---------------------------------------------------------------------------

-- COMPATIBILITY: nothing here rewrites an existing row. Every existing profile
-- keeps its role, its is_active flag and its company_id, so the seeded dev
-- users, the deployment ADMIN and every existing business record keep their
-- current company association and remain functional.
-- ============================================================================
