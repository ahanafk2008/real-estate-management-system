-- ---------------------------------------------------------------------------
-- 00057: F-A — refund-before-cancel guard for cancel_bmr.
--
-- P1 FINANCIAL DEFECT (read-only lifecycle audit):
--
--   cancel_bmr previously required only status = 'ACTIVE'. A BMR holding
--   refundable/paid customer money could therefore be cancelled while money
--   was still outstanding/refundable. Because a cancelled BMR is terminal
--   (no path back to ACTIVE) and refund_payment requires an ACTIVE BMR
--   (00042), the customer's previously paid money became permanently
--   non-refundable — a financial dead-end.
--
--   The cancellation pre-condition is now REFUND-BEFORE-CANCEL: a BMR with
--   refundable/paid customer money must not be cancellable until that money
--   has been dealt with.
--
--   The authoritative measure of "refundable/paid customer money held by
--   this BMR" is the sum of ACTIVE payment_allocations of the BMR — exactly
--   v_bmr_ledger.total_paid, and exactly the same primitive refund_payment
--   uses for its own per-payment "net refundable" limit (00042). Refunded /
--   bounced / cancelled allocations are REVERSED by their own functions, so
--   once the paid money has been returned (refund_payment) the measure
--   reconciles to zero and cancellation is permitted.
--
--   The guard runs INSIDE the SECURITY DEFINER transaction, after the BMR
--   row lock (serialization with record_payment/refund_payment, which lock
--   the same row first) and after the ACTIVE check, and BEFORE any mutation:
--   a rejected cancellation performs no state change and writes no audit.
--
-- Behaviour preserved verbatim from 00036: require_admin + owns_bmr, the BMR
-- row lock, the ACTIVE check, the unpaid-obligation cancellation
-- (installments / development charges / registration charges — paid ones keep
-- their history), the plot-link cancellation, the audit row, the untouched
-- properties.status and the terminal CANCELLED semantics.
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
  update public.registration_charges set status = 'CANCELLED', updated_by = v_actor where bmr_id = p_bmr_id and paid_amount = 0;
  update public.bmr_properties set status = 'CANCELLED' where bmr_id = p_bmr_id and status = 'ACTIVE';

  perform public.write_audit(
    v_actor, 'CANCEL', 'bmr_accounts', p_bmr_id,
    'BMR ' || v_number || ' cancelled' || case when p_reason is null then '' else ' (' || p_reason || ')' end,
    v_bmr,
    jsonb_build_object('status', 'CANCELLED')
  );
end $$;

-- Execution permissions: preserve the pre-existing ACL pattern (00036) —
-- revoked from PUBLIC, granted to authenticated.
revoke all on function public.cancel_bmr(uuid, text, uuid) from public;
grant execute on function public.cancel_bmr(uuid, text, uuid) to authenticated;