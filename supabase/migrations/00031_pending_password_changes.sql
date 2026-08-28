-- ---------------------------------------------------------------------------
-- 00031: Pending password changes (email-link verified password updates)
--
-- Supports Account Settings → Privacy & Security → Change Password with an
-- EMAIL-LINK VERIFICATION step (no OTP):
--
--   1. User submits current password + new password in the app.
--   2. Server verifies the current password (Supabase Auth sign-in probe),
--      stores ONLY an AES-256-GCM encrypted copy of the new password here,
--      and emails a short-lived single-use verification link.
--   3. When the link is opened, /auth/password-verify exchanges the Supabase
--      code, claims the row ATOMICALLY (single-use), decrypts the stored
--      password and applies it via Supabase Auth using the user's own fresh
--      recovery session.
--
-- SECURITY:
--   * RLS is enabled with NO policies → completely inaccessible to anon and
--     authenticated clients. Only the service-role key may touch this table.
--   * Rows hold no plaintext secrets; token_hash stores SHA-256 of the opaque
--     random token carried in the email link.
--   * One row per user: issuing/resending rotates the token hash, instantly
--     invalidating earlier links.
-- ---------------------------------------------------------------------------

create table public.pending_password_changes (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null unique references auth.users (id) on delete cascade,
    -- Email the verification link was sent to (read from the authenticated
    -- user on the server; never accepted from the browser).
    email text not null,
    encrypted_new_password text not null,
    token_hash text not null,
    expires_at timestamptz not null,
    consumed_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.pending_password_changes enable row level security;

-- Privileges: SERVICE ROLE ONLY.
--
--   * No grants are issued to `anon` or `authenticated`: this table holds
--     encrypted password material for pending changes and must be invisible
--     to every PostgREST caller (deny-all on top of deny-all RLS).
--   * `service_role` is explicitly granted DML because the app accesses this
--     table exclusively through lib/supabase/service.ts (server-side,
--     "server-only" import graph). The role carries BYPASSRLS, so the missing
--     RLS policies do not block it.
--   * Never SELECT/decrypt via any other pathway; there is no SQL interface
--     exposed for consuming rows except claimPendingPasswordChange().
grant select, insert, update, delete on public.pending_password_changes to service_role;

