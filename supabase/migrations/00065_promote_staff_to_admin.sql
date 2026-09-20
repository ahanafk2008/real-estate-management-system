-- ---------------------------------------------------------------------------
-- 00065: STAFF → ADMIN promotion (Batch 4Q).
--
-- Implements the approved promotion lifecycle decided in Batch 4P and designed
-- in Batch 4O (tests/batch4o/REPORT.md §12–§14, tests/batch4p/REPORT.md §22):
--
--   new signup → STAFF → authorized ADMIN promotion → ADMIN
--
-- Promotion authority (4P): trusted-operator bootstrap provisions the FIRST
-- production ADMIN manually (NOT implemented here — it remains a privileged
-- SQL-editor/service-role operation); every subsequent promotion is performed
-- by an active, MFA-enrolled, session-MFA-verified ADMIN through this RPC.
--
-- CONTRACT (fixed by 4O/4P — deliberately narrow):
--   * Exactly ONE transition: STAFF → ADMIN. The destination role is encoded
--     in this function; callers cannot supply a role value.
--   * Caller must be: authenticated (auth.uid()), an active ADMIN
--     (public.require_admin), and MFA-enrolled. The app layer additionally
--     enforces session MFA verification (requireAdmin() → hasSatisfiedMfa(),
--     the established 4O/4P mechanism) before the RPC is reachable; the
--     database enforces the enrollment half of the contract, which it can
--     verify from profiles.mfa_enrolled_at (server-maintained, 00061/00063).
--   * Target must: exist, be active, currently hold role STAFF, and be
--     MFA-enrolled (4O §8/§21: "Target: enrolled at promotion time").
--   * Self-promotion (actor = target) is rejected by the database operation
--     itself — never only by the UI.
--   * Mutation scope: the target profile's `role` column ONLY (profiles has
--     no owner_id — ownership lives on business tables keyed to the target's
--     own uid, and those are never touched). id, is_active, mfa_enrolled_at
--     and every other column are untouched.
--     Business tables are never read or written here.
--   * Audit: one public.write_audit row in the SAME transaction as the role
--     change (canonical audit infrastructure, 00010/00024) — the audit row can
--     never be out of sync with the transition.
--   * Concurrency: the target row is locked (FOR UPDATE) before validation and
--     the write is a conditional single-row UPDATE, so two ADMINs racing on the
--     same STAFF account produce exactly one successful transition and one
--     audit row; the loser fails with "already an ADMIN".
-- ---------------------------------------------------------------------------

create or replace function public.promote_staff_to_admin(p_target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor         uuid;
  v_prev_role     public.user_role;
  v_target_active boolean;
  v_target_name   text;
  v_updated       int;
begin
  if p_target_user_id is null then
    raise exception 'promote_staff_to_admin: target user is required';
  end if;

  -- Authorization: authenticated session bound to an active ADMIN actor.
  -- require_admin() binds the actor to auth.uid() and rejects any
  -- caller-supplied mismatch; it is used, not modified.
  v_actor := public.require_admin(null);

  -- Promoter MFA enrollment (server-maintained marker, 00061/00063). Session
  -- MFA verification for the caller is enforced by the application layer
  -- (requireAdmin() → hasSatisfiedMfa()) — the same established mechanism as
  -- every other ADMIN operation; no parallel MFA system is introduced here.
  if (select mfa_enrolled_at from public.profiles where id = v_actor) is null then
    raise exception 'promote_staff_to_admin: caller MFA is not enrolled';
  end if;

  -- Self-promotion is a privilege-escalation attempt, rejected by the
  -- database operation itself (not only by the UI).
  if p_target_user_id = v_actor then
    raise exception 'promote_staff_to_admin: self-promotion is not allowed';
  end if;

  -- Lock the target row so concurrent promotions serialize on it; the
  -- validation below is the authoritative gate for the locked row.
  select role, is_active, full_name
    into v_prev_role, v_target_active, v_target_name
    from public.profiles
   where id = p_target_user_id
   for update;

  if v_prev_role is null then
    raise exception 'promote_staff_to_admin: target user not found';
  end if;
  if not v_target_active then
    raise exception 'promote_staff_to_admin: target user is not active';
  end if;
  if v_prev_role = 'ADMIN' then
    raise exception 'promote_staff_to_admin: target user is already an ADMIN';
  end if;
  if v_prev_role <> 'STAFF' then
    raise exception 'promote_staff_to_admin: target user is not STAFF';
  end if;
  -- 4O/4P target contract: the target must have enrolled MFA before ADMIN
  -- activation (ADMIN accounts are mandatorily MFA-gated by the app).
  if (select mfa_enrolled_at from public.profiles where id = p_target_user_id) is null then
    raise exception 'promote_staff_to_admin: target user MFA is not enrolled';
  end if;

  -- The ONLY write: the target's role, conditionally, in one row.
  -- Everything else on the profile row is left untouched.
  update public.profiles
     set role = 'ADMIN'
   where id = p_target_user_id
     and role = 'STAFF'
     and is_active;

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'promote_staff_to_admin: concurrent role change detected; no promotion applied';
  end if;

  -- Canonical audit event, same transaction as the role change. write_audit
  -- binds actor_id to auth.uid() (00024), so the audit row is actor-attributed
  -- and cannot be impersonated.
  perform public.write_audit(
    v_actor,
    'ROLE_PROMOTE',
    'profiles',
    p_target_user_id,
    coalesce(v_target_name, p_target_user_id::text) || ' promoted from STAFF to ADMIN',
    jsonb_build_object('role', v_prev_role),
    jsonb_build_object('role', 'ADMIN')
  );
end $$;

-- Execution restricted to authenticated sessions (project convention for
-- privileged definer functions — see 00013/00023/00012).
revoke all on function public.promote_staff_to_admin(uuid) from public;
revoke all on function public.promote_staff_to_admin(uuid) from anon;
grant execute on function public.promote_staff_to_admin(uuid) to authenticated;

