-- ============================================================================
-- 00075: Staff invitations — ADMIN-issued, company-bound, single-use (Batch 4Z).
--
-- WHAT THIS CORRECTS FROM BATCH 4Y
--   Batch 4Y implemented an earlier reading of the product in which public
--   signup produced a COMPANY-LESS STAFF profile that then had to call
--   bootstrap_company() to obtain a workspace. The client's final model is the
--   opposite:
--     * public signup  -> a brand-new PRIVATE company; the creator is its
--       initial ADMIN;
--     * STAFF accounts -> exist ONLY through an ADMIN-issued invitation that is
--       bound to the inviting ADMIN's own company.
--   The correction is deliberately the smallest one that satisfies both, and it
--   reuses the 4X/4Y infrastructure instead of replacing it:
--     (a) 00073's bootstrap primitive becomes the signup backend: the
--         provisioning body lives in public.provision_own_company() and BOTH
--         handle_new_user() (public signup) and bootstrap_company() (kept for
--         compatibility) call it, so there is exactly ONE provisioning body
--         and no duplicated logic;
--     (b) the staff-invitation platform that 00073 section 3 documented as
--         "future work" ships here. Membership in an EXISTING company now has
--         a self-service path — and the invitation TOKEN, never client input,
--         selects both the company and the role.
--   Nothing from 4X/4Y is deleted. The hostile-signup-metadata failures, the
--   profiles anti-escalation guard (00043/00063/00069/00073), the
--   "membership is infrastructure-only for client DML" rule, every RLS
--   predicate, MFA enforcement and the audit trail are untouched.
--
-- FINAL ACCOUNT MODEL (authoritative)
--   email/password or Google signup on /signup
--     -> new private company + role ADMIN + is_active true, atomically, in the
--        same transaction that creates the profile.
--   staff invitation link (created by an ADMIN, carries a 256-bit token)
--     -> role STAFF + is_active true + the INVITING company. The employer's
--        company and the STAFF role come from the invitation row; the request
--        may not name a role, a company_id, an organization, an admin flag or
--        an invitation code that is not a real unexpired unused token.
--
-- INVITATION SECURITY MODEL
--   * The token is 32 CSPRNG bytes (gen_random_bytes) rendered as
--     64 lowercase hex characters, minted INSIDE the database and returned to
--     the creating ADMIN's session exactly once. The client never supplies a
--     token or a hash, so it can never pre-compute a token it knows.
--   * Only sha256(token) is stored (token_hash, UNIQUE). The plaintext token
--     exists in the response of the creating call, in the invitation URL the
--     ADMIN copies, and nowhere else — it is never written to a table, to the
--     audit trail or to a log.
--   * The table is closed to clients for INSERT/UPDATE/DELETE (no grants) and
--     only one company's active ADMINs may SELECT a row — and even then
--     without the token_hash column, which is not granted to `authenticated`.
--   * There is no role column and no caller-supplied company: a row is created
--     only by public.create_staff_invitation(), which hard-codes the inviting
--     ADMIN's current_company_id() and the STAFF role at acceptance time.
--   * Single-use, expiring, revocable: accept_staff_invitation() locks the row
--     FOR UPDATE, then rejects used / revoked / expired tokens, and marks
--     used_at + used_by in the same transaction that grants membership.
--   * An account that already belongs to a company is NEVER transferred: the
--     acceptance is refused outright. There is no join-any-company RPC and no
--     ownership/membership transfer anywhere in this system.
--
-- DATABASE-ENFORCED BOUNDARY
--   Every decision above is made by SECURITY DEFINER functions that bind the
--   actor to auth.uid() (public.require_admin(), 00012) and to
--   public.current_company_id() (00066). The browser UI and the Server Actions
--   call these functions; they never decide authorization themselves.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Table: public.company_invitations
-- ---------------------------------------------------------------------------
create table if not exists public.company_invitations (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.organizations(id) on delete cascade,
  token_hash  text not null unique,
  created_by  uuid not null references public.profiles(id),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  used_by     uuid references public.profiles(id),
  revoked_at  timestamptz,

  constraint chk_company_invitations_expiry check (expires_at > created_at),
  constraint chk_company_invitations_used check (used_at is null or used_by is not null)
);

create index if not exists idx_company_invitations_company
  on public.company_invitations(company_id);

create index if not exists idx_company_invitations_token_hash
  on public.company_invitations(token_hash);

create index if not exists idx_company_invitations_active
  on public.company_invitations(company_id, expires_at)
  where used_at is null and revoked_at is null;

-- ---------------------------------------------------------------------------
-- 2. RLS & ACL: public.company_invitations
-- ---------------------------------------------------------------------------
grant usage on schema extensions to authenticated, anon;

alter table public.company_invitations enable row level security;

-- Untrusted channels lose all table-level write privileges
revoke insert, update, delete, truncate on public.company_invitations from authenticated, anon, public;
revoke all on public.company_invitations from anon, public;

-- Authenticated clients cannot read token_hash column directly
revoke select on public.company_invitations from authenticated;
grant select (id, company_id, created_by, created_at, expires_at, used_at, used_by, revoked_at)
  on public.company_invitations to authenticated;

-- RLS: active ADMIN of the invitation's company only
drop policy if exists company_invitations_select_admin on public.company_invitations;
create policy company_invitations_select_admin on public.company_invitations
  for select
  to authenticated
  using (
    public.is_admin() and company_id = public.current_company_id()
  );

-- Company-scoped view omitting token_hash
create or replace view public.v_company_invitations
with (security_invoker = true) as
select id, company_id, created_by, created_at, expires_at, used_at, used_by, revoked_at
  from public.company_invitations;

grant select on public.v_company_invitations to authenticated;
revoke all on public.v_company_invitations from anon, public;

-- ---------------------------------------------------------------------------
-- 3. Core internal provisioning primitive: public.provision_own_company
-- ---------------------------------------------------------------------------
create or replace function public.provision_own_company(
  p_user_id uuid,
  p_company_name text,
  p_full_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_company uuid;
  v_name text;
  v_full_name text;
  v_rows int;
begin
  if p_user_id is null then
    raise exception 'provision_own_company: user id is required';
  end if;

  -- Disallow if user already belongs to a company
  if exists (select 1 from public.profiles where id = p_user_id and company_id is not null) then
    raise exception 'provision_own_company: user already belongs to a company';
  end if;

  v_name := nullif(btrim(coalesce(p_company_name, '')), '');
  if v_name is null then
    v_name := 'Workspace';
  end if;
  if length(v_name) > 120 then
    v_name := left(v_name, 120);
  end if;

  v_full_name := coalesce(nullif(btrim(coalesce(p_full_name, '')), ''), 'User');

  -- Mint new company
  insert into public.organizations (name, is_active)
  values (v_name, true)
  returning id into v_company;

  -- Create or update profile as initial ADMIN of the new company
  insert into public.profiles (id, full_name, role, is_active, company_id)
  values (p_user_id, v_full_name, 'ADMIN', true, v_company)
  on conflict (id) do update
     set company_id = v_company,
         role = 'ADMIN',
         is_active = true,
         updated_at = now()
   where public.profiles.id = p_user_id
     and public.profiles.company_id is null;
  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception 'provision_own_company: profile assignment failed (profile already belongs to a company or changed concurrently)';
  end if;

  -- Audit log for company creation
  insert into public.audit_logs
    (actor_id, owner_id, company_id, action, entity_type, entity_id, summary, old_values, new_values)
  values
    (p_user_id, p_user_id, v_company, 'COMPANY_BOOTSTRAP', 'organizations', v_company,
     'Company created during signup/provisioning; creator provisioned as ADMIN', null,
     jsonb_build_object('name', v_name, 'role', 'ADMIN'));

  return v_company;
end $$;

revoke all on function public.provision_own_company(uuid, text, text) from public;
revoke all on function public.provision_own_company(uuid, text, text) from anon;
revoke all on function public.provision_own_company(uuid, text, text) from authenticated;

-- ---------------------------------------------------------------------------
-- 4. Backward-compatible bootstrap_company(p_name text)
-- ---------------------------------------------------------------------------
create or replace function public.bootstrap_company(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_actor uuid;
  v_role public.user_role;
  v_active boolean;
  v_name text;
begin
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

  return public.provision_own_company(v_actor, v_name);
end $$;

revoke all on function public.bootstrap_company(text) from public;
revoke all on function public.bootstrap_company(text) from anon;
grant execute on function public.bootstrap_company(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. handle_new_user() trigger: public signup & invitation acceptance
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_full_name text;
  v_company_name text;
  v_inv_token text;
  v_inv_hash text;
  v_inv record;
  v_rows int;
begin
  v_full_name := coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1), 'User');

  -- Case A: Invitation token supplied in signup metadata
  v_inv_token := nullif(btrim(new.raw_user_meta_data->>'invitation_token'), '');
  if v_inv_token is not null then
    v_inv_hash := encode(extensions.digest(v_inv_token, 'sha256'), 'hex');

    select id, company_id into v_inv
      from public.company_invitations
     where token_hash = v_inv_hash
       and revoked_at is null
       and used_at is null
       and expires_at > now()
       for update;

    if v_inv.id is null then
      raise exception 'handle_new_user: invalid, expired, or revoked invitation token';
    end if;

    -- Provision as STAFF in the invited company
    insert into public.profiles (id, full_name, role, is_active, company_id)
    values (new.id, v_full_name, 'STAFF', true, v_inv.company_id)
    on conflict (id) do update
       set company_id = v_inv.company_id,
           role = 'STAFF',
           is_active = true,
           updated_at = now()
     where public.profiles.id = new.id
       and public.profiles.company_id is null;

    -- Mark invitation used
    update public.company_invitations
       set used_at = now(),
           used_by = new.id
     where id = v_inv.id
       and used_at is null
       and revoked_at is null;
    get diagnostics v_rows = row_count;

    if v_rows <> 1 then
      raise exception 'handle_new_user: invitation was consumed concurrently';
    end if;

    -- Audit
    insert into public.audit_logs
      (actor_id, owner_id, company_id, action, entity_type, entity_id, summary, old_values, new_values)
    values
      (new.id, new.id, v_inv.company_id, 'STAFF_INVITATION_ACCEPTED', 'company_invitations', v_inv.id,
       'Staff invitation accepted during signup; user provisioned as STAFF', null,
       jsonb_build_object('company_id', v_inv.company_id, 'role', 'STAFF'));

    return new;
  end if;

  -- Case B: Normal public signup.
  -- Client cannot pick role, company_id, or an existing company.
  -- Optional company name or fallback to full_name / email workspace.
  v_company_name := nullif(btrim(new.raw_user_meta_data->>'company_name'), '');
  if v_company_name is null then
    v_company_name := v_full_name || '''s Workspace';
  end if;
  if length(v_company_name) > 120 then
    v_company_name := left(v_company_name, 120);
  end if;

  perform public.provision_own_company(new.id, v_company_name, v_full_name);
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 6. RPC: public.create_staff_invitation
-- ---------------------------------------------------------------------------
create or replace function public.create_staff_invitation(
  p_expires_in interval default interval '7 days'
)
returns text
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_actor uuid;
  v_company uuid;
  v_raw_token bytea;
  v_token text;
  v_token_hash text;
  v_inv_id uuid;
  v_expires_in interval;
  v_expires_at timestamptz;
begin
  -- Active ADMIN requirement
  v_actor := public.require_admin(null);

  -- Caller's active company membership (server-side, never caller-supplied)
  v_company := public.current_company_id();
  if v_company is null then
    raise exception 'create_staff_invitation: caller does not belong to an active company';
  end if;

  v_expires_in := coalesce(p_expires_in, interval '7 days');
  if v_expires_in <= interval '0' then
    raise exception 'create_staff_invitation: expiration interval must be positive';
  end if;
  v_expires_at := now() + v_expires_in;

  -- 32 cryptographically secure random bytes = 256 bits of entropy
  v_raw_token := extensions.gen_random_bytes(32);
  v_token := encode(v_raw_token, 'hex');
  v_token_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');

  insert into public.company_invitations (
    company_id,
    token_hash,
    created_by,
    created_at,
    expires_at
  )
  values (
    v_company,
    v_token_hash,
    v_actor,
    now(),
    v_expires_at
  )
  returning id into v_inv_id;

  -- Audit log: actor, action, company_id, entity_id. Plaintext token is NOT logged.
  insert into public.audit_logs
    (actor_id, owner_id, company_id, action, entity_type, entity_id, summary, old_values, new_values)
  values
    (v_actor, v_actor, v_company, 'STAFF_INVITATION_CREATED', 'company_invitations', v_inv_id,
     'Staff invitation created by ADMIN', null,
     jsonb_build_object('invitation_id', v_inv_id, 'expires_at', v_expires_at));

  -- Returns the plaintext token exactly once
  return v_token;
end $$;

revoke all on function public.create_staff_invitation(interval) from public;
revoke all on function public.create_staff_invitation(interval) from anon;
grant execute on function public.create_staff_invitation(interval) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. RPC: public.revoke_staff_invitation
-- ---------------------------------------------------------------------------
create or replace function public.revoke_staff_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_actor uuid;
  v_company uuid;
  v_inv_company uuid;
  v_revoked_at timestamptz;
  v_used_at timestamptz;
begin
  if p_invitation_id is null then
    raise exception 'revoke_staff_invitation: invitation id is required';
  end if;

  -- Active ADMIN requirement
  v_actor := public.require_admin(null);

  -- Caller's active company membership
  v_company := public.current_company_id();
  if v_company is null then
    raise exception 'revoke_staff_invitation: caller does not belong to an active company';
  end if;

  select company_id, revoked_at, used_at
    into v_inv_company, v_revoked_at, v_used_at
    from public.company_invitations
   where id = p_invitation_id
     for update;

  if v_inv_company is null then
    raise exception 'revoke_staff_invitation: invitation not found';
  end if;

  if v_inv_company is distinct from v_company then
    raise exception 'revoke_staff_invitation: permission denied for invitation belonging to another company';
  end if;

  -- Safe if already revoked or used (no-op)
  if v_revoked_at is not null or v_used_at is not null then
    return;
  end if;

  update public.company_invitations
     set revoked_at = now()
   where id = p_invitation_id;

  insert into public.audit_logs
    (actor_id, owner_id, company_id, action, entity_type, entity_id, summary, old_values, new_values)
  values
    (v_actor, v_actor, v_company, 'STAFF_INVITATION_REVOKED', 'company_invitations', p_invitation_id,
     'Staff invitation revoked by ADMIN', null,
     jsonb_build_object('invitation_id', p_invitation_id));
end $$;

revoke all on function public.revoke_staff_invitation(uuid) from public;
revoke all on function public.revoke_staff_invitation(uuid) from anon;
grant execute on function public.revoke_staff_invitation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. RPC: public.accept_staff_invitation
-- ---------------------------------------------------------------------------
create or replace function public.accept_staff_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_actor uuid;
  v_role public.user_role;
  v_active boolean;
  v_company uuid;
  v_token text;
  v_token_hash text;
  v_inv_id uuid;
  v_inv_company uuid;
  v_expires_at timestamptz;
  v_used_at timestamptz;
  v_revoked_at timestamptz;
  v_rows int;
begin
  v_actor := auth.uid();
  if v_actor is null then
    raise exception 'accept_staff_invitation: authenticated session required';
  end if;

  select role, is_active, company_id into v_role, v_active, v_company
    from public.profiles
   where id = v_actor
     for update;

  if v_role is null then
    raise exception 'accept_staff_invitation: profile not found for authenticated user';
  end if;
  if not v_active then
    raise exception 'accept_staff_invitation: account is inactive';
  end if;
  if v_company is not null then
    raise exception 'accept_staff_invitation: caller already belongs to a company; company transfer is not permitted';
  end if;

  v_token := nullif(btrim(coalesce(p_token, '')), '');
  if v_token is null then
    raise exception 'accept_staff_invitation: invitation token is required';
  end if;

  v_token_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');

  select id, company_id, expires_at, used_at, revoked_at
    into v_inv_id, v_inv_company, v_expires_at, v_used_at, v_revoked_at
    from public.company_invitations
   where token_hash = v_token_hash
     for update;

  if v_inv_id is null then
    raise exception 'accept_staff_invitation: invalid invitation token';
  end if;
  if v_revoked_at is not null then
    raise exception 'accept_staff_invitation: invitation has been revoked';
  end if;
  if v_used_at is not null then
    raise exception 'accept_staff_invitation: invitation has already been used';
  end if;
  if v_expires_at <= now() then
    raise exception 'accept_staff_invitation: invitation has expired';
  end if;

  -- Mark invitation used
  update public.company_invitations
     set used_at = now(),
         used_by = v_actor
   where id = v_inv_id
     and used_at is null
     and revoked_at is null;
  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception 'accept_staff_invitation: invitation was consumed concurrently';
  end if;

  -- Provision profile as STAFF in the inviting company
  update public.profiles
     set company_id = v_inv_company,
         role = 'STAFF',
         is_active = true,
         updated_at = now()
   where id = v_actor
     and company_id is null;
  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception 'accept_staff_invitation: profile already has a company assigned';
  end if;

  -- Audit log
  insert into public.audit_logs
    (actor_id, owner_id, company_id, action, entity_type, entity_id, summary, old_values, new_values)
  values
    (v_actor, v_actor, v_inv_company, 'STAFF_INVITATION_ACCEPTED', 'company_invitations', v_inv_id,
     'Staff invitation accepted; user provisioned as STAFF', null,
     jsonb_build_object('company_id', v_inv_company, 'role', 'STAFF'));

  return v_inv_company;
end $$;

revoke all on function public.accept_staff_invitation(text) from public;
revoke all on function public.accept_staff_invitation(text) from anon;
grant execute on function public.accept_staff_invitation(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. RPC: public.get_staff_invitation_details (safe invitation preview)
-- ---------------------------------------------------------------------------
create or replace function public.get_staff_invitation_details(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_token text;
  v_token_hash text;
  v_company_name text;
  v_expires_at timestamptz;
  v_used_at timestamptz;
  v_revoked_at timestamptz;
begin
  v_token := nullif(btrim(coalesce(p_token, '')), '');
  if v_token is null then
    return jsonb_build_object('valid', false, 'reason', 'missing_token');
  end if;

  v_token_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');

  select o.name, i.expires_at, i.used_at, i.revoked_at
    into v_company_name, v_expires_at, v_used_at, v_revoked_at
    from public.company_invitations i
    join public.organizations o on o.id = i.company_id
   where i.token_hash = v_token_hash;

  if v_company_name is null then
    return jsonb_build_object('valid', false, 'reason', 'not_found');
  end if;
  if v_revoked_at is not null then
    return jsonb_build_object('valid', false, 'reason', 'revoked');
  end if;
  if v_used_at is not null then
    return jsonb_build_object('valid', false, 'reason', 'already_used');
  end if;
  if v_expires_at <= now() then
    return jsonb_build_object('valid', false, 'reason', 'expired');
  end if;

  return jsonb_build_object(
    'valid', true,
    'company_name', v_company_name,
    'expires_at', v_expires_at
  );
end $$;

revoke all on function public.get_staff_invitation_details(text) from public;
grant execute on function public.get_staff_invitation_details(text) to anon, authenticated;