-- ---------------------------------------------------------------------------
-- 00047: Phase 5 - settlement cancellation / reopening.
--
-- early_settlement completes a BMR atomically: it records ONE settlement
-- payment (payments.created_at = the transaction timestamp), allocates it to
-- every remaining obligation, sets the plot links COMPLETED, the plots SOLD
-- and the BMR COMPLETED, and writes the STATUS_CHANGE audit row
-- ('early settlement completed') in the SAME transaction - so the settlement
-- payment of a BMR is uniquely identified by the audit row carrying the same
-- created_at on the same bmr_id. cancel_settlement uses exactly that existing
-- identity mechanism (no new settlement table, no marker column, no GUC) to
-- reverse a settlement atomically:
--
--   * every ACTIVE allocation of the settlement payment is REVERSED (history
--     preserved, never deleted) - the allocation-cache trigger then restores
--     installments.paid_amount / development_charges.paid_amount /
--     registration_charges.paid_amount / bmr_properties.booking_money_received,
--     each verified in-transaction against the ACTIVE-allocation totals
--     (fail-closed on any mismatch; no cache column is hand-written);
--   * the settlement payment becomes CANCELLED (payment CANCEL audit);
--   * the settlement-completed bmr_properties rows reopen COMPLETED -> ACTIVE
--     (historical CANCELLED links are never touched);
--   * their plots return SOLD -> BOOKED (never AVAILABLE; the property stays
--     actively linked to the reopened BMR);
--   * the BMR reopens COMPLETED -> ACTIVE with a distinct audit summary
--     ('settlement cancelled - BMR reopened' - the settlement summary is never
--     reused), so early_settlement can settle the BMR again. The old payment
--     stays CANCELLED with REVERSED allocations and keeps its audit trail;
--     it is never selected as the current settlement again (the payment is
--     no longer ACTIVE).
--
-- Authorisation: require_admin(p_actor_id) (auth.uid()-bound active ADMIN)
-- + owns_bmr(p_bmr_id). ACTIVE refunds on the settlement payment reject the
-- cancellation (no auto-cancel).
--
-- SECURITY ARCHITECTURE - the transaction-scoped control-row marker:
--   The trigger guards below previously made COMPLETED links and SOLD plots
--   permanently final. The ONLY legitimate revival is this authorised
--   cancellation workflow, so the guards permit their one narrow transition
--   (bmr_properties COMPLETED -> ACTIVE, properties SOLD -> BOOKED,
--   bmr_accounts COMPLETED -> ACTIVE) exclusively while a row exists in
--   public.settlement_cancellation_marker for the affected BMR.
--
--   The marker table:
--     * is created with NO DML privilege for public / anon / authenticated /
--       service_role (only the minimum SELECT the trigger guards need to
--       evaluate their exception branches is granted);
--     * is written (INSERT/DELETE) ONLY by the SECURITY DEFINER
--       cancel_settlement function, strictly inside its own transaction:
--       insert marker -> authorised reversal/reopen work -> delete marker ->
--       final audit. Any failure rolls the marker back with everything else;
--     * is never application/business data and never persists after the
--       transaction (DELETE before return; guaranteed again by rollback).
--
--   No GUC is used. set_config/current_setting ('app.cancel_settlement.bmr'
--   or anything else) can NOT authorise any transition - a spoofed GUC has
--   no effect because the guards exclusively read the marker table.
--
--   Direct-write closure (in this migration, following 00044/00046):
--     * authenticated loses INSERT/UPDATE/DELETE on bmr_properties and
--       bmr_accounts entirely (the app never writes either table directly;
--       every link/BMR mutation is a SECURITY DEFINER RPC);
--     * authenticated loses table-level UPDATE on properties and keeps only
--       the column grant the app actually uses (size, size_unit, price,
--       notes - updateProperty never writes status; archiveProperty is the
--       remove_property RPC);
--     * authenticated loses DELETE on properties (no application path deletes
--       a properties row; removal is the remove_property soft-delete RPC).
--   RLS policies are untouched; postgres / service_role / the table owner as
--   trusted channels keep every privilege. SELECT everywhere is untouched.
--
-- Lock order inside cancel_settlement (MUST NOT be reversed):
--   1. settlement payment row (FOR UPDATE)
--   2. BMR row (FOR UPDATE)
--   3. settlement allocations (FOR UPDATE, created_at/id order)
--   This matches refund_payment / cancel_payment / edit_payment / bounce_cheque
--   (payment row first, BMR row second), so concurrent financial mutations
--   against the same settlement cannot deadlock.
--
-- The caller-supplied p_payment_id is never trusted by itself:
--   * the payment must exist, must belong to p_bmr_id and must be ACTIVE;
--   * the BMR must be COMPLETED;
--   * the payment.created_at must pair with EXACTLY ONE 'early settlement
--     completed' STATUS_CHANGE audit row on the BMR (entity_type =
--     'bmr_accounts', action = 'STATUS_CHANGE', summary = 'early settlement
--     completed', entity_id = p_bmr_id, created_at = payment.created_at).
--   This protects against an old cancelled settlement payment, a new
--   settlement after reopening, multiple historical settlement audits and
--   arbitrary non-settlement payment ids.
-- ---------------------------------------------------------------------------
-- 1. Transaction-scoped settlement-cancellation marker table.
--    Control row ONLY - never business data. See the header comment.
-- ---------------------------------------------------------------------------
create table public.settlement_cancellation_marker (
  bmr_id     uuid primary key,
  created_at timestamptz not null default now()
);

-- No DML for any application/API/service-backed role; only the markers' OWNER
-- (postgres = SECURITY DEFINER cancel_settlement) may insert/delete.
revoke all on public.settlement_cancellation_marker from public;
revoke all on public.settlement_cancellation_marker from anon;
revoke all on public.settlement_cancellation_marker from authenticated;
revoke all on public.settlement_cancellation_marker from service_role;

-- The trigger guards run as the role performing the DML on the guarded tables.
-- authenticated (column-granted properties UPDATE, e.g. updateProperty) fires
-- properties_guard, which must read the marker to evaluate the SOLD->BOOKED
-- exception branch. service_role/owner can fire the guards through trusted
-- writes. They receive the MINIMUM read privilege - SELECT only; INSERT /
-- UPDATE / DELETE stay denied.
grant select on public.settlement_cancellation_marker to authenticated;
grant select on public.settlement_cancellation_marker to service_role;

-- ---------------------------------------------------------------------------
-- 2. Trigger guard redefinitions (Phase 5 exceptions ONLY; every existing
--    invariant is preserved verbatim).
-- ---------------------------------------------------------------------------
create or replace function public.bmr_accounts_guard() returns trigger
language plpgsql as $$
begin
  if new.bmr_number is distinct from old.bmr_number
     or new.generated_at is distinct from old.generated_at
     or new.installment_count is distinct from old.installment_count
     or new.installment_amount is distinct from old.installment_amount then
    raise exception 'bmr_accounts: business identity and installment terms are immutable after creation';
  end if;
  if new.owner_id is distinct from old.owner_id then
    raise exception 'bmr_accounts: owner_id is immutable; a BMR cannot be transferred between users';
  end if;
  if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
    raise exception 'bmr_accounts: a cancelled BMR cannot be reactivated';
  end if;
  -- Phase 5: a COMPLETED BMR may only reopen to ACTIVE through the authorised
  -- cancel_settlement workflow (marker present). Without the marker the
  -- transition is rejected - closing the previously-open direct-write revival.
  if old.status = 'COMPLETED' and new.status = 'ACTIVE'
     and not exists (
       select 1 from public.settlement_cancellation_marker m where m.bmr_id = old.id) then
    raise exception 'bmr_accounts: a completed BMR can only be reopened by the authorised settlement cancellation';
  end if;
  if new.status = 'ACTIVE' and new.cancelled_at is not null then
    raise exception 'bmr_accounts: an ACTIVE BMR cannot carry a cancellation timestamp';
  end if;
  return new;
end $$;

create or replace function public.bmr_properties_guard() returns trigger
language plpgsql as $$
begin
  if new.bmr_id is distinct from old.bmr_id
     or new.property_id is distinct from old.property_id
     or new.booking_money_amount is distinct from old.booking_money_amount then
    raise exception 'bmr_properties: link identity and booking-money term are immutable';
  end if;
  if old.status in ('CANCELLED', 'COMPLETED') and new.status is distinct from old.status then
    -- Phase 5: the ONLY revival allowed anywhere is COMPLETED -> ACTIVE while
    -- the settlement-cancellation marker names the link's BMR. CANCELLED
    -- links stay permanently final; COMPLETED links stay final otherwise.
    if not (old.status = 'COMPLETED' and new.status = 'ACTIVE'
            and exists (
              select 1 from public.settlement_cancellation_marker m
               where m.bmr_id = new.bmr_id)) then
      raise exception 'bmr_properties: % is a final state and cannot be revived', old.status;
    end if;
  end if;
  return new;
end $$;create or replace function public.properties_guard() returns trigger
language plpgsql as $$
begin
  if new.project_id is distinct from old.project_id
     or new.plot_number is distinct from old.plot_number then
    raise exception 'properties: project and plot_number are immutable';
  end if;
  if (old.status = 'BOOKED' and new.status = 'AVAILABLE')
     or (old.status = 'SOLD' and new.status <> 'SOLD') then
    -- Phase 5: the ONLY revival allowed anywhere is SOLD -> BOOKED and ONLY
    -- while the settlement-cancellation marker names a BMR under which the
    -- property has an ACTIVE link right now. This scopes the restore to the
    -- freshly reopened links of the marker's BMR and prevents cross-BMR
    -- restoration (a SOLD plot of an unrelated BMR has no ACTIVE link under
    -- the marker's BMR).
    if not (old.status = 'SOLD' and new.status = 'BOOKED'
            and exists (
              select 1
                from public.settlement_cancellation_marker m
                join public.bmr_properties bp on bp.bmr_id = m.bmr_id
               where bp.property_id = new.id
                 and bp.status = 'ACTIVE')) then
      raise exception 'properties: illegal status transition % -> %', old.status, new.status;
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Direct-write closure: authenticated no longer has arbitrary DML on the
--    guarded business tables. SELECT stays granted (reads unchanged).
--    Verified against the repository surface before revoking:
--      * bmr_accounts / bmr_properties: the app only SELECTs them; every
--        mutation goes through SECURITY DEFINER RPCs (create_bmr,
--        link_plot_to_bmr, early_settlement, cancel_bmr, ...).
--      * properties: the app INSERTs (createProperty) and UPDATEs exactly
--        size/size_unit/price/notes (updateProperty); removal is the
--        remove_property RPC (soft-delete). No application path DELETEs a
--        properties row.
-- ---------------------------------------------------------------------------
revoke insert, update, delete on public.bmr_accounts from authenticated;
revoke insert, update, delete on public.bmr_properties from authenticated;

revoke update on public.properties from authenticated;
grant update (size, size_unit, price, notes) on public.properties to authenticated;
revoke delete on public.properties from authenticated;

-- ---------------------------------------------------------------------------
-- 4. cancel_settlement - reverse a settlement and reopen the BMR atomically.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_settlement(
  p_bmr_id uuid,
  p_reason text,
  p_actor_id uuid,
  p_payment_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_payment jsonb;
  v_pay_created_at timestamptz;
  v_bmr_status public.bmr_status;
  v_audit_matches int;
  v_active_refunds int;
  v_alloc record;
  v_bad_cache int;
begin
  -- 1. Validate actor/admin/ownership.
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'cancel_settlement: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;

  -- 2. Lock the settlement payment row FIRST (mandated lock order: payment,
  --    then BMR, then allocations).
  select to_jsonb(p), p.created_at into v_payment, v_pay_created_at
    from public.payments p
   where p.id = p_payment_id
     for update;
  if v_payment is null then
    raise exception 'cancel_settlement: payment % does not exist', p_payment_id;
  end if;

  -- 3. The caller-supplied p_payment_id is never trusted by itself: it must
  --    point at THIS BMR and must be ACTIVE. An old cancelled settlement
  --    payment, a payment of another BMR, or an arbitrary payment id is
  --    rejected here.
  if (v_payment->>'bmr_id')::uuid is distinct from p_bmr_id then
    raise exception 'cancel_settlement: payment % does not belong to BMR %', p_payment_id, p_bmr_id;
  end if;
  if v_payment->>'status' <> 'ACTIVE' then
    raise exception 'cancel_settlement: settlement payment % is not ACTIVE (%)', p_payment_id, v_payment->>'status';
  end if;

  -- 4. Lock the BMR row and require COMPLETED.
  select status into v_bmr_status
    from public.bmr_accounts
   where id = p_bmr_id
     for update;
  if v_bmr_status is null then
    raise exception 'cancel_settlement: BMR % does not exist', p_bmr_id;
  end if;
  if v_bmr_status <> 'COMPLETED' then
    raise exception 'cancel_settlement: BMR % is not COMPLETED (%)', p_bmr_id, v_bmr_status;
  end if;

  -- 5. Re-verify the settlement identity: the payment must pair EXACTLY with
  --    the 'early settlement completed' STATUS_CHANGE audit row written in the
  --    same transaction (same created_at on the same bmr_id). Unambiguous:
  --    exactly one matching audit row. This defeats old cancelled settlement
  --    payments, a new settlement after reopening, multiple historical
  --    settlement audits and arbitrary non-settlement payment ids.
  select count(*) into v_audit_matches
    from public.audit_logs
   where entity_type = 'bmr_accounts'
     and action = 'STATUS_CHANGE'
     and summary = 'early settlement completed'
     and entity_id = p_bmr_id
     and created_at = v_pay_created_at;
  if v_audit_matches is distinct from 1 then
    raise exception 'cancel_settlement: settlement identity for BMR % and payment % is ambiguous or missing (matching audits %)',
      p_bmr_id, p_payment_id, coalesce(v_audit_matches, 0);
  end if;

  -- 6. Reject any ACTIVE refund attached to the settlement payment.
  select count(*) into v_active_refunds
    from public.refunds
   where payment_id = p_payment_id
     and status = 'ACTIVE';
  if v_active_refunds > 0 then
    raise exception 'cancel_settlement: payment % has % active refund(s); cancel or reverse them first', p_payment_id, v_active_refunds;
  end if;-- 7. Insert the transaction-scoped authorisation marker. It exists ONLY
  --    inside this transaction, satisfies the trigger-guard exceptions below,
  --    and is deleted before the function returns (any failure rolls it back
  --    with the whole operation).
  insert into public.settlement_cancellation_marker (bmr_id)
  values (p_bmr_id);

  -- 8. Reverse every ACTIVE allocation of the settlement payment (same
  --    cancellation semantics as cancel_payment, including the per-allocation
  --    reverse audit). The sync_allocation_caches trigger recomputes every
  --    paid_amount / booking_money_received cache from the ACTIVE history.
  for v_alloc in
    select a.id
      from public.payment_allocations a
     where a.payment_id = p_payment_id
       and a.status = 'ACTIVE'
     order by a.created_at, a.id
       for update
  loop
    update public.payment_allocations
       set status = 'REVERSED',
           reversed_at = now(),
           reversed_by_allocation_id = v_alloc.id
     where id = v_alloc.id;
    perform public.write_audit(
      v_actor, 'REVERSE', 'payment_allocations', v_alloc.id,
      'allocation reversed by settlement cancellation',
      null,
      jsonb_build_object('status', 'REVERSED'));
  end loop;

  -- 9. Financial cache correctness - mandatory verification. No cache column
  --    is hand-written: the nested allocation-sync triggers restore
  --    installments.paid_amount, development_charges.paid_amount,
  --    registration_charges.paid_amount and
  --    bmr_properties.booking_money_received. Fail closed if any recomputed
  --    cache does not equal its ACTIVE-allocation total.
  select count(*) into v_bad_cache
    from (
      select i.id
        from public.installments i
       where i.bmr_id = p_bmr_id
         and i.paid_amount <> coalesce((
           select sum(a.amount) from public.payment_allocations a
            where a.installment_id = i.id and a.status = 'ACTIVE'), 0)
      union all
      select dc.id
        from public.development_charges dc
       where dc.bmr_id = p_bmr_id
         and dc.paid_amount <> coalesce((
           select sum(a.amount) from public.payment_allocations a
            where a.development_charge_id = dc.id and a.status = 'ACTIVE'), 0)
      union all
      select rc.id
        from public.registration_charges rc
       where rc.bmr_id = p_bmr_id
         and rc.paid_amount <> coalesce((
           select sum(a.amount) from public.payment_allocations a
            where a.registration_charge_id = rc.id and a.status = 'ACTIVE'), 0)
      union all
      select bp.id
        from public.bmr_properties bp
       where bp.bmr_id = p_bmr_id
         and bp.booking_money_received <> coalesce((
           select sum(a.amount) from public.payment_allocations a
            where a.bmr_property_id = bp.id
              and a.allocation_type = 'BOOKING'
              and a.status = 'ACTIVE'), 0)
    ) c;
  if v_bad_cache > 0 then
    raise exception 'cancel_settlement: cache verification failed (%) rows inconsistent after allocation reversal', v_bad_cache;
  end if;

  -- 10. Cancel the settlement payment + the normal payment CANCEL audit.
  update public.payments set status = 'CANCELLED' where id = p_payment_id;
  perform public.write_audit(
    v_actor, 'CANCEL', 'payments', p_payment_id,
    coalesce(p_reason, 'settlement payment cancelled'),
    v_payment,
    jsonb_build_object('status', 'CANCELLED'));

  -- 11. Reopen the settlement-completed links COMPLETED -> ACTIVE. Only links
  --     the settlement completed are touched; historical CANCELLED links stay
  --     CANCELLED (early_settlement's invariant: it completes every ACTIVE
  --     link of the BMR, so the COMPLETED set here is exactly the settled set).
  update public.bmr_properties
     set status = 'ACTIVE'
   where bmr_id = p_bmr_id
     and status = 'COMPLETED';

  -- 12. Restore the freshly reopened links' plots SOLD -> BOOKED, scoped to
  --     the marker BMR's ACTIVE links. Never an unrestricted property-id list
  --     and never AVAILABLE; the properties_guard additionally enforces the
  --     same marker/ACTIVE-link relationship per row.
  update public.properties p
     set status = 'BOOKED'
    from public.bmr_properties bp
   where bp.bmr_id = p_bmr_id
     and bp.status = 'ACTIVE'
     and bp.property_id = p.id;

  -- 13. Reopen the BMR COMPLETED -> ACTIVE (bmr_accounts_guard exception is
  --     satisfied solely by the still-present marker).
  update public.bmr_accounts
     set status = 'ACTIVE'
   where id = p_bmr_id;

  -- 14. Delete the marker BEFORE the final audit write (marker lifecycle:
  --     insert -> authorised work -> delete -> final audit).
  delete from public.settlement_cancellation_marker where bmr_id = p_bmr_id;

  -- 15. Final BMR status-change audit with its own summary - the settlement
  --     summary 'early settlement completed' is never reused for cancellation.
  perform public.write_audit(
    v_actor, 'STATUS_CHANGE', 'bmr_accounts', p_bmr_id,
    'settlement cancelled - BMR reopened',
    null,
    jsonb_build_object(
      'status', 'ACTIVE',
      'previous_status', 'COMPLETED',
      'reason', p_reason,
      'settlement_payment_id', p_payment_id));
end $$;

-- Execution permissions: preserve the established ACL pattern (EXECUTE revoked
-- from PUBLIC, granted to authenticated).
revoke all on function public.cancel_settlement(uuid, text, uuid, uuid) from public;
grant execute on function public.cancel_settlement(uuid, text, uuid, uuid) to authenticated;