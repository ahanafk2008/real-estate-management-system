-- ---------------------------------------------------------------------------
-- 00061: MFA/2FA foundation (schema only — no auth-flow changes)
--
-- Prepares the database for TOTP multi-factor authentication (Phase 1):
--
--   1. profiles.mfa_enrolled_at — server-maintained enrollment state marker.
--      NOT user editable: only server-side security flows may write it.
--      Deliberately NOT projected through any public profile view
--      (v_profile_directory selects an explicit column list, so this column
--      stays physically unreachable through it).
--
--   2. mfa_recovery_codes — hashed single-use recovery codes for MFA bypass.
--      Plaintext recovery codes are NEVER stored: only a hash of each code
--      (same philosophy as pending_password_changes.token_hash).
--
-- SECURITY (mirrors 00031_pending_password_changes / 00032_recovery_email):
--   * RLS is enabled with NO policies → completely inaccessible to anon and
--     authenticated clients. Only the service-role key may touch this table.
--   * `service_role` is explicitly granted DML because the app accesses this
--     table exclusively through server-side, "server-only" code paths. The
--     role carries BYPASSRLS, so the missing RLS policies do not block it.
-- ---------------------------------------------------------------------------

-- 1. Enrollment state marker on profiles (nullable = not enrolled).
alter table public.profiles
    add column if not exists mfa_enrolled_at timestamptz;

comment on column public.profiles.mfa_enrolled_at is
    'Server-maintained MFA enrollment state. Set when a user completes TOTP enrollment; not user editable.';

-- 2. Hashed MFA recovery codes (service-role only).
create table public.mfa_recovery_codes (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    -- SHA-256 (or stronger) hash of a single recovery code. NEVER plaintext.
    code_hash text not null,
    created_at timestamptz not null default now(),
    used_at timestamptz
);

-- A given hashed code can exist only once per user (single-use enforcement
-- happens in the consuming server flow; this is the storage-level guard).
alter table public.mfa_recovery_codes
    add constraint mfa_recovery_codes_user_id_code_hash_key
    unique (user_id, code_hash);

create index mfa_recovery_codes_user_id_idx
    on public.mfa_recovery_codes (user_id);

alter table public.mfa_recovery_codes enable row level security;

-- Privileges: SERVICE ROLE ONLY (no grants to anon/authenticated).
grant select, insert, update, delete on public.mfa_recovery_codes to service_role;
