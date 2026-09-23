-- ---------------------------------------------------------------------------
-- 00076: cancel_bmr — leave ALREADY-VOIDED registration charges alone.
--
-- DEFECT (confirmed against the live database in Batch 46C):
--
--   The registration-charge leg of cancel_bmr (00036 -> 00057) voided every
--   zero-paid charge of the BMR:
--
--       update public.registration_charges
--          set status = 'CANCELLED', updated_by = v_actor
--        where bmr_id = p_bmr_id
--          and paid_amount = 0;                 -- <-- also matches CANCELLED rows
--
--   That predicate also selects charges that are ALREADY CANCELLED (a voided
--   charge keeps paid_amount = 0). The registration_charges_guard (00036 ->
--   00041) rejects every edit of a voided charge:
--
--       'registration_charges: a voided charge cannot be edited'
--
--   so cancel_bmr raised, and the whole SECURITY DEFINER transaction rolled
--   back: an otherwise-cancellable ACTIVE BMR (no refundable/paid money left —
--   the F-A guard in 00057 had already passed) stayed ACTIVE forever as soon
--   as one of its registration charges had been voided through the normal
--   Void action. The BMR was effectively un-cancellable.
--
-- FIX (one predicate; nothing else changes):
--
--       ... and paid_amount = 0 and status = 'ACTIVE'
--
--   Only currently-ACTIVE, zero-paid registration charges are voided during
--   BMR cancellation. A charge that is already CANCELLED is not part of the
--   statement's result set at all, so the guard is never asked to edit it and
--   its state (status / updated_by / updated_at) is left exactly as it was.
--
-- SIBLING PREDICATES — DELIBERATELY NOT CHANGED (audited, not assumed):
--
--   The installment and development-charge legs keep their 00057 form.
--   Neither terminal-state guard has registration_charges' blanket rule:
--     * installments_guard (00011)          — blocks revival and cancelling a
--       paid installment only;
--     * development_charges_guard (00011 -> 00070) — blocks revival only.
--   Both therefore ALLOW a terminal CANCELLED row to be re-written to
--   CANCELLED, i.e. those two statements are already idempotent for
--   previously-voided rows and a second cancellation of the same BMR is
--   blocked earlier by the ACTIVE-BMR check. Adding `status = 'ACTIVE'` there
--   would be a behaviour change with no correctness or idempotency reason, so
--   this migration does not touch them (only registration_charges has the
--   guard conflict that made cancellation abort transactionally).
--
-- Behaviour preserved verbatim from 00057: require_admin + owns_bmr, the BMR
-- row lock, the ACTIVE check, the F-A refund-before-cancel guard, the
-- unpaid-obligation cancellation (installments / development charges /
-- registration charges — paid ones keep their history), the plot-link
-- cancellation, the audit row, the untouched properties.status and the
-- terminal CANCELLED semantics. No registration_charges_guard change, no ACL
-- change beyond re-issuing the existing revoke/grant pair.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_bmr(p_bmr_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_bmr jsonb;
  v_status public.bmr_status;
  v_number integer;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'cancel_bmr: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select to_jsonb(b) into v_bmr from public.bmr_accounts b where id = p_bmr_id for update;
  if v_bmr is null then
    raise exception 'cancel_bmr: BMR % does not exist', p_bmr_id;
  end if;
  v_status := v_bmr->>'status';
  v_number := v_bmr->>'bmr_number';
  if v_status <> 'ACTIVE' then
    raise exception 'cancel_bmr: BMR % is not active', p_bmr_id;
  end if;

  -- F-A guard: a BMR that still holds refundable/paid customer money (any
  -- ACTIVE payment allocation) cannot be cancelled. The paid money must be
  -- returned through the existing refund_payment path first; once the
  -- allocations are REVERSED the check passes. No mutation happens here.
  if exists (
    select 1 from public.payment_allocations a
     where a.bmr_id = p_bmr_id and a.status = 'ACTIVE'
  ) then
    raise exception 'cancel_bmr: BMR % cannot be cancelled while refundable/paid customer money remains. Refund the applicable payments first', p_bmr_id;
  end if;

  update public.bmr_accounts set status = 'CANCELLED', cancelled_at = now(), cancelled_by = v_actor where id = p_bmr_id;
  update public.installments set status = 'CANCELLED' where bmr_id = p_bmr_id and paid_amount = 0;
  update public.development_charges set status = 'CANCELLED' where bmr_id = p_bmr_id and paid_amount = 0;
  -- Only currently-ACTIVE zero-paid charges are voided; already-voided rows
  -- must stay untouched (the guard forbids editing them at all).
  update public.registration_charges set status = 'CANCELLED', updated_by = v_actor where bmr_id = p_bmr_id and paid_amount = 0 and status = 'ACTIVE';
  update public.bmr_properties set status = 'CANCELLED' where bmr_id = p_bmr_id and status = 'ACTIVE';

  perform public.write_audit(
    v_actor, 'CANCEL', 'bmr_accounts', p_bmr_id,
    'BMR ' || v_number || ' cancelled' || case when p_reason is null then '' else ' (' || p_reason || ')' end,
    v_bmr,
    jsonb_build_object('status', 'CANCELLED')
  );
end $$;

-- Execution permissions: preserve the pre-existing ACL pattern (00036/00057) —
-- revoked from PUBLIC, granted to authenticated.
revoke all on function public.cancel_bmr(uuid, text, uuid) from public;
grant execute on function public.cancel_bmr(uuid, text, uuid) to authenticated;
