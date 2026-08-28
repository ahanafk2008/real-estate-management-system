-- ---------------------------------------------------------------------------
-- 00032: Recovery email support
--
-- Adds a verified recovery_email column to profiles and a dedicated
-- pending-verification table for the email-link confirmation flow.
--
-- SECURITY:
--   * recovery_email_verifications has RLS enabled with NO policies →
--     completely inaccessible to anon and authenticated clients. Only the
--     service-role key may touch this table.
--   * Rows hold no plaintext secrets; token_hash stores SHA-256 of the
--     opaque random token carried in the email link.
--   * One row per user: issuing/resending rotates the token hash, instantly
--     invalidating earlier links.
-- ---------------------------------------------------------------------------

-- Verified recovery email on the profile (nullable; set only after verification)
alter table public.profiles
    add column if not exists recovery_email text,
    add column if not exists recovery_email_verified_at timestamptz;

-- Constraint: recovery email must be a valid email format if present
alter table public.profiles
    add constraint profiles_recovery_email_format
    check (recovery_email is null or recovery_email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$');

-- Pending recovery-email verifications (service-role only)
create table public.recovery_email_verifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null unique references auth.users (id) on delete cascade,
    -- Proposed recovery email (read from the authenticated user on the server;
    -- never accepted from the browser).
    email text not null,
    token_hash text not null,
    expires_at timestamptz not null,
    consumed_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.recovery_email_verifications enable row level security;

-- Privileges: SERVICE ROLE ONLY.
--   * No grants are issued to `anon` or `authenticated`: this table holds
--     verification tokens and must be invisible to every PostgREST caller
--     (deny-all on top of deny-all RLS).
--   * `service_role` is explicitly granted DML because the app accesses this
--     table exclusively through lib/supabase/service.ts (server-side,
--     "server-only" import graph). The role carries BYPASSRLS, so the missing
--     RLS policies do not block it.
grant select, insert, update, delete on public.recovery_email_verifications to service_role;