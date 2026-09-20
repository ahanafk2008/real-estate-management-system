-- =============================================================================
-- 00056: early_settlement — consume the ADJUSTMENT_DISCOUNT inside the plan.
--
-- BUG (found by the documented DEMO reseed workflow, demo_seed.sql §9b):
--   early_settlement (00036) validated p_amount against the authoritative
--   ledger remaining balance — the gross remainders MINUS the total of the
--   ACTIVE ADJUSTMENT_DISCOUNT rows (00039's v_bmr_ledger counts discount
--   rows as NEGATIVE payable) — but built the settlement plan from the GROSS
--   remainders, because discount rows can never receive money
--   (apply_allocation_plan rejects ADJUSTMENT_DISCOUNT targets, 00036). On
--   any BMR with an ACTIVE discount the plan total therefore exceeded the
--   validated amount by exactly the discount and record_payment rejected the
--   settlement outright:
--
--     record_payment: plan total (293500.00) must equal the payment amount
--                     (291000.00)            -- 2500 = the discount
--
--   This contradicted 00036's own documented contract for the function:
--   "ADJUSTMENT_DISCOUNT rows reduce the settlement amount (they cannot
--   receive money), so the discount total is subtracted from the
--   registration-charge remainders, keeping the plan total equal to the
--   authoritative ledger remaining balance."
--
-- FIX (minimal financial-logic change):
--   After the gross plan is assembled, the discount is consumed by
--   UNDER-allocating the payable plan entries: the plan is walked BACKWARDS
--   (latest-added targets first), so the discount lands on the registration
--   charges first — exactly the documented absorber — and then, only if it
--   exceeds every registration-charge remainder, cascades through the
--   development charges and booking money in reverse plan order. INSTALLMENT
--   entries are never reduced: installments are all-or-nothing by schema
--   (installments_check: paid_amount is 0 or the full amount), so a discount
--   can never be funded partially onto an installment. Zeroed entries are
--   dropped (apply_allocation_plan requires positive amounts). The plan
--   therefore totals EXACTLY v_remaining (gross remainders - discount): the
--   amount the customer actually pays. Every cap still holds because
--   under-allocation can never over-fund a target, and the ledger invariant
--   is preserved exactly: total_paid increases by v_remaining, so remaining
--   reaches 0 and the residual left on the absorber target equals the
--   discount the ledger already nets out.
--
--   UNCHANGED (deliberately — no guard is weakened or bypassed):
--   require_admin + owns_bmr, the BMR row lock, the exact-amount validation,
--   record_payment's plan-total check, apply_allocation_plan's caps and
--   discount "cannot receive money" rule, the v_bmr_ledger authority, and
--   the status transitions. With no ACTIVE discount (v_discount = 0) the
--   pass-through loop rebuilds the identical plan, so behaviour for
--   discount-free BMRs is unchanged.
--
--   Guard for the unbalanceable edge (discount larger than every remaining
--   registration charge, development charge and booking money): the
--   settlement is rejected with an explicit exception, because the leftover
--   could only land on installments, which the schema forbids from being
--   partially funded.
--
-- Regression tests: supabase/tests/settlement_test.sql tests 10-13.
-- =============================================================================

create or replace function public.early_settlement(
  p_bmr_id uuid,
  p_amount numeric(14, 2),
  p_payment_date date,
  p_method public.payment_method,
  p_actor_id uuid,
  p_notes text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_plan jsonb := '[]'::jsonb;
  v_funded_plan jsonb := '[]'::jsonb;
  v_remaining numeric(14, 2) := 0;
  v_discount numeric(14, 2);
  v_disc_left numeric(14, 2);
  v_rem numeric(14, 2);
  v_status public.bmr_status;
  v_payment_id uuid;
  r record;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'early_settlement: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select status into v_status from public.bmr_accounts where id = p_bmr_id for update;
  if v_status is null then
    raise exception 'early_settlement: BMR % does not exist', p_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'early_settlement: BMR % is not active', p_bmr_id;
  end if;

  select coalesce(sum(rc.amount), 0) into v_discount
    from public.registration_charges rc
   where rc.bmr_id = p_bmr_id and rc.status = 'ACTIVE' and rc.charge_type = 'ADJUSTMENT_DISCOUNT';

  for r in
    select id, booking_money_amount - booking_money_received as rem
      from public.bmr_properties
     where bmr_id = p_bmr_id and status = 'ACTIVE'
       and booking_money_received < booking_money_amount
  loop
    v_plan := v_plan || jsonb_build_object('type', 'BOOKING', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', r.id);
    v_remaining := v_remaining + r.rem;
  end loop;
  -- Remaining balances (00034): an installment may be partially paid, so fund
  -- whatever is left of it instead of assuming wholly-unpaid installments.
  for r in
    select id, amount - paid_amount as rem from public.installments
     where bmr_id = p_bmr_id and status = 'ACTIVE' and paid_amount < amount
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;
  for r in
    select id, amount_due - paid_amount as rem from public.development_charges
     where bmr_id = p_bmr_id and status = 'ACTIVE' and paid_amount < amount_due
  loop
    v_plan := v_plan || jsonb_build_object('type', 'DEV_CHARGE', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;
  -- Registration charges (00036): settle whatever remains on each ACTIVE,
  -- payable row; ADJUSTMENT_DISCOUNT rows are never funded.
  for r in
    select id, amount - paid_amount as rem, charge_type from public.registration_charges
     where bmr_id = p_bmr_id and status = 'ACTIVE'
       and charge_type <> 'ADJUSTMENT_DISCOUNT'
       and paid_amount < amount
    order by created_at
  loop
    v_plan := v_plan || jsonb_build_object('type', 'REG_CHARGE', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;

  -- -------------------------------------------------------------------------
  -- 00056: consume the discount inside the plan. The plan above holds the
  -- GROSS remainders; discount rows can never receive money, so the discount
  -- is consumed by under-allocating the payable entries — walked BACKWARDS so
  -- the registration charges (the plan's tail, the documented absorber) are
  -- reduced first, then dev charges and booking money. INSTALLMENT entries
  -- are never reduced: installments are all-or-nothing by schema
  -- (installments_check: paid_amount is 0 or the full amount), so a discount
  -- can never be funded partially onto an installment. Zeroed entries are
  -- dropped; untouched entries are prepended verbatim so the final plan keeps
  -- its original order. After this pass the plan total equals v_remaining
  -- exactly (gross remainders minus the discount), the authoritative ledger
  -- remaining balance.
  -- -------------------------------------------------------------------------
  v_disc_left := v_discount;
  -- jsonb arrays are 0-based: walk n-1 .. 0 (backwards), never n..1.
  for i in reverse jsonb_array_length(v_plan) - 1..0 loop
    if v_disc_left <= 0 or v_plan -> i ->> 'type' = 'INSTALLMENT' then
      v_funded_plan := (v_plan -> i) || v_funded_plan;
    else
      v_rem := (v_plan -> i ->> 'amount')::numeric(14, 2)
               - least(v_disc_left, (v_plan -> i ->> 'amount')::numeric(14, 2));
      v_disc_left := v_disc_left - least(v_disc_left, (v_plan -> i ->> 'amount')::numeric(14, 2));
      if v_rem > 0 then
        v_funded_plan := jsonb_build_object('type', v_plan -> i ->> 'type',
                                            'target_id', (v_plan -> i ->> 'target_id')::uuid,
                                            'amount', v_rem,
                                            'bmr_property_id', (v_plan -> i ->> 'bmr_property_id')::uuid)
                         || v_funded_plan;
      end if;
    end if;
  end loop;
  if v_disc_left > 0 then
    raise exception 'early_settlement: the active ADJUSTMENT_DISCOUNT (%) exceeds the remaining registration charges, development charges and booking money; the plan cannot be balanced because installments cannot be partially funded', v_discount;
  end if;
  v_plan := v_funded_plan;

  -- Discounts reduce the final settlement amount; the plan above now funds
  -- exactly this balance.
  v_remaining := v_remaining - v_discount;

  if p_amount is null or p_amount <> v_remaining then
    raise exception 'early_settlement: amount (%) must exactly equal the remaining balance (%)', p_amount, v_remaining;
  end if;

  v_payment_id := public.record_payment(p_bmr_id, p_amount, p_payment_date, p_method, v_plan, v_actor, p_notes => p_notes);

  update public.bmr_properties set status = 'COMPLETED' where bmr_id = p_bmr_id and status = 'ACTIVE';
  update public.properties set status = 'SOLD'
   where id in (select property_id from public.bmr_properties where bmr_id = p_bmr_id);
  update public.bmr_accounts set status = 'COMPLETED' where id = p_bmr_id;

  perform public.write_audit(
    v_actor, 'STATUS_CHANGE', 'bmr_accounts', p_bmr_id,
    'early settlement completed',
    null,
    jsonb_build_object('status', 'COMPLETED')
  );
  return v_payment_id;
end $$;
