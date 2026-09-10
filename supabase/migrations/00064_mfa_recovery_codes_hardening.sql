-- ---------------------------------------------------------------------------
-- 00064: MFA recovery codes hardening (audit findings).
--
-- PART 1 — EXPLICIT TABLE PRIVILEGES (HIGH defence in depth):
--   Migration 00061 documented mfa_recovery_codes as "SERVICE ROLE ONLY (no
--   grants to anon/authenticated)" but only performed the positive GRANT to
--   service_role. Supabase's default privileges also grant ALL table
--   privileges on new tables in schema public to anon/authenticated, so on
--   every real project the table was silently table-privileged for untrusted
--   roles. RLS (enabled, no policies) filtered row access, but privilege
--   level access remained an unnecessary attack surface (e.g. RLS does not
--   apply to TRUNCATE).
--   REVOKE ALL closes that surface. service_role keeps its explicit 00061
--   grant, so the server-side flows (issue/consume/delete via the
--   service-role client) are unaffected.
--
-- PART 2 — ATOMIC REGENERATION:
--   issueRecoveryCodes() (lib/server/mfa.ts) replaced the set with two
--   separate PostgREST requests: DELETE the old codes, then INSERT the new
--   set. A failure between the halves (network, restart, constraint) left
--   the user with ZERO recovery codes. mfa_regenerate_recovery_codes()
--   performs the delete + insert in ONE SQL statement, so it is atomic: any
--   failure rolls both halves back and the previous set stays intact.
--
--   SECURITY DEFINER + pinned search_path (project convention, e.g.
--   write_audit in 00012/00024). EXECUTE is revoked from PUBLIC (and
--   explicitly from anon/authenticated — Supabase grants function execute to
--   PUBLIC by default) and granted to service_role ONLY, because the
--   function must never be callable by a user session (a caller could
--   otherwise forge arbitrary code hashes for any user).
-- ---------------------------------------------------------------------------

-- 1. Untrusted API channels lose every table privilege on the code hashes.
revoke all on public.mfa_recovery_codes from anon, authenticated;

-- 2. Atomic delete + insert of a user's whole hashed recovery-code set.
--    Returns the number of codes stored (expected: the full new set).
create or replace function public.mfa_regenerate_recovery_codes(
  p_user_id uuid,
  p_code_hashes text[]
) returns integer
language plpgsql
security definer
set search_path = pg_catalog, public as $$
declare
  v_count integer;
begin
  if p_user_id is null then
    raise exception 'mfa_regenerate_recovery_codes: p_user_id is required';
  end if;
  if p_code_hashes is null or coalesce(array_length(p_code_hashes, 1), 0) = 0 then
    raise exception 'mfa_regenerate_recovery_codes: p_code_hashes is required';
  end if;

  -- ONE statement: the DELETE and the INSERT commit or roll back together.
  with deleted as (
    delete from public.mfa_recovery_codes
     where user_id = p_user_id
  )
  insert into public.mfa_recovery_codes (user_id, code_hash)
  select p_user_id, h
    from unnest(p_code_hashes) as h;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

comment on function public.mfa_regenerate_recovery_codes(uuid, text[]) is
  'Atomic delete+insert of a user''s hashed MFA recovery-code set. Server-side (service-role) flows only.';

-- Service-role only: never callable by anon/authenticated sessions.
revoke all on function public.mfa_regenerate_recovery_codes(uuid, text[]) from public;
revoke all on function public.mfa_regenerate_recovery_codes(uuid, text[]) from anon, authenticated;
grant execute on function public.mfa_regenerate_recovery_codes(uuid, text[]) to service_role;
