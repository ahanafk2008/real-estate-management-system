-- ---------------------------------------------------------------------------
-- 00093: MFA recovery grant tracking (single-use enforcement)
--
-- Adds a server-side tracking table for recovery grants to enforce:
--   1. Single-use consumption (atomic claim)
--   2. Session binding (real Supabase session ID, not user.id)
--   3. Expiry enforcement (reduced from 12h to 60min)
--   4. Revocation on security events (password change, MFA re-enroll, logout)
--
-- SECURITY:
--   * RLS enabled with NO policies → completely inaccessible to anon and
--     authenticated clients. Only the service-role key may touch this table.
--   * Grant tokens are never stored; only SHA-256 hashes of the grant ID.
--   * One active grant per user: issuing a new grant revokes the previous.
-- ---------------------------------------------------------------------------

-- Recovery grant tracking table (service-role only)
create table public.mfa_recovery_grants (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    -- SHA-256 hash of the grant_id from the signed cookie (v1.userId.expiresAt.grantId[.sessionId].sig)
    grant_id_hash text not null,
    -- The actual Supabase session ID this grant is bound to (from access_token prefix)
    session_id text not null,
    expires_at timestamptz not null,
    consumed_at timestamptz,
    revoked_at timestamptz,
    revoked_reason text,
    created_at timestamptz not null default now()
);

-- One active grant per user (enforced by application logic + partial unique index)
create unique index mfa_recovery_grants_user_id_active_unique
    on public.mfa_recovery_grants (user_id)
    where consumed_at is null and revoked_at is null;

-- Index for cleanup and lookups
create index mfa_recovery_grants_user_id_idx
    on public.mfa_recovery_grants (user_id);

create index mfa_recovery_grants_expires_at_idx
    on public.mfa_recovery_grants (expires_at);

alter table public.mfa_recovery_grants enable row level security;

-- Privileges: SERVICE ROLE ONLY.
revoke all on public.mfa_recovery_grants from anon, authenticated;
grant select, insert, update, delete on public.mfa_recovery_grants to service_role;

-- ---------------------------------------------------------------------------
-- Helper function: Hash a grant ID (SHA-256 hex)
-- ---------------------------------------------------------------------------
create or replace function public.hash_grant_id(p_grant_id text) returns text
language plpgsql
security definer
set search_path = pg_catalog, public, extensions as $$
begin
    return encode(digest(p_grant_id::text, 'sha256'::text), 'hex');
end $$;

revoke all on function public.hash_grant_id(text) from public;
revoke all on function public.hash_grant_id(text) from anon, authenticated;
grant execute on function public.hash_grant_id(text) to service_role;

-- ---------------------------------------------------------------------------
-- Atomic claim function: consume a recovery grant exactly once
-- Returns the grant row if successfully claimed, null otherwise
-- ---------------------------------------------------------------------------
create or replace function public.claim_mfa_recovery_grant(
    p_user_id uuid,
    p_grant_id_hash text,
    p_session_id text
) returns public.mfa_recovery_grants
language plpgsql
security definer
set search_path = pg_catalog, public as $$
declare
    v_grant public.mfa_recovery_grants;
begin
    if p_user_id is null or p_grant_id_hash is null or p_session_id is null then
        return null;
    end if;

    -- Atomic single-use claim: UPDATE only matches while unconsumed, unrevoked, unexpired, and session matches
    update public.mfa_recovery_grants
       set consumed_at = now()
     where user_id = p_user_id
       and grant_id_hash = p_grant_id_hash
       and session_id = p_session_id
       and consumed_at is null
       and revoked_at is null
       and expires_at > now()
    returning * into v_grant;

    return v_grant;
end $$;

comment on function public.claim_mfa_recovery_grant(uuid, text, text) is
    'Atomically consume a recovery grant (single-use). Returns grant row if claimed, null if not found/already used/expired/revoked/session mismatch. Server-side (service-role) only.';

revoke all on function public.claim_mfa_recovery_grant(uuid, text, text) from public;
revoke all on function public.claim_mfa_recovery_grant(uuid, text, text) from anon, authenticated;
grant execute on function public.claim_mfa_recovery_grant(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Revoke all active grants for a user (on password change, MFA re-enroll, explicit logout)
-- ---------------------------------------------------------------------------
create or replace function public.revoke_mfa_recovery_grants(
    p_user_id uuid,
    p_reason text
) returns integer
language plpgsql
security definer
set search_path = pg_catalog, public as $$
declare
    v_count integer;
begin
    if p_user_id is null then
        return 0;
    end if;

    update public.mfa_recovery_grants
       set revoked_at = now(),
           revoked_reason = p_reason
     where user_id = p_user_id
       and consumed_at is null
       and revoked_at is null;

    get diagnostics v_count = row_count;
    return v_count;
end $$;

comment on function public.revoke_mfa_recovery_grants(uuid, text) is
    'Revoke all unconsumed recovery grants for a user (security event). Returns count revoked. Server-side (service-role) only.';

revoke all on function public.revoke_mfa_recovery_grants(uuid, text) from public;
revoke all on function public.revoke_mfa_recovery_grants(uuid, text) from anon, authenticated;
grant execute on function public.revoke_mfa_recovery_grants(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Cleanup expired grants (can be run via pg_cron or scheduled job)
-- ---------------------------------------------------------------------------
create or replace function public.cleanup_expired_mfa_recovery_grants()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public as $$
declare
    v_count integer;
begin
    delete from public.mfa_recovery_grants
     where expires_at < now() - interval '24 hours'; -- Keep consumed/revoked for audit

    get diagnostics v_count = row_count;
    return v_count;
end $$;

comment on function public.cleanup_expired_mfa_recovery_grants() is
    'Clean up expired recovery grants older than 24h. Returns count deleted. Server-side (service-role) only.';

revoke all on function public.cleanup_expired_mfa_recovery_grants() from public;
revoke all on function public.cleanup_expired_mfa_recovery_grants() from anon, authenticated;
grant execute on function public.cleanup_expired_mfa_recovery_grants() to service_role;
