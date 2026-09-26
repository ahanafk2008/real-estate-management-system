-- ---------------------------------------------------------------------------
-- 00079: early_settlement — correct the discount-absorber error message after
--        00077 made "installments cannot be partially funded" untrue.
--
-- CONTEXT (D-2 follow-up; see 00077 / 00078):
--   00077 dropped the obsolete installments_check (paid_amount = 0 or
--   paid_amount = amount), so partial installment funding is a supported,
--   tested payment decision everywhere it belongs (apply_allocation_plan, the
--   Record Payment wizard, edit_payment). The 00056/00070 early-settlement
--   discount absorber, however, still never reduces INSTALLMENT plan entries:
--   a discount is consumed by under-funding registration charges, development
--   charges and booking money only. That behaviour is deliberately unchanged —
--   it is the 00056 business rule, not a schema restriction.
--
-- DEFECT (message only):
--   When a discount exceeds every one of those remainders, early_settlement
--   raises
--     '... the plan cannot be balanced because installments cannot be
--      partially funded'
--   That clause now contradicts the shipped system: partial installments ARE
--   allowed (00077), so the sentence misattributes a policy choice of the
--   absorber to a schema rule that no longer exists. An admin who reads it and
--   then records a partial installment payment through the wizard finds the
--   message was false.
--
-- FIX (forward-only; 00070 is historical and is never edited):
--   * recreate public.early_settlement with the same body, but the raised
--     message now states the actual rule — a settlement discount is never
--     applied to installments, which are funded at their full remaining
--     balance. The sentence keeps the 'cannot be balanced' wording the
--     settlement tests and operator runbooks match on;
--   * the stale inline comment that justified the exclusion with
--     'installments_check: paid_amount is 0 or the full amount' is corrected to
--     name the 00056 business rule and migration 00077.
--   Nothing else changes: same signature, same SECURITY DEFINER, same
--   search_path, same plan construction, same caps, same audit rows. Behaviour
--   is untouched, so no settlement outcome moves.
--
-- The settlement suite pins both halves: regression 13 still requires the
-- rejection (and 'cannot be balanced'), and additionally asserts that the
-- message no longer claims installments cannot be partially funded.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.early_settlement(p_bmr_id uuid, p_amount numeric, p_payment_date date, p_method payment_method, p_actor_id uuid, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_actor := public.require_company_member(p_actor_id);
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
  -- reduced first, then dev charges and booking money. INSTALLMENT entries are
  -- never reduced: that is the 00056 business rule (a settlement discount is
  -- absorbed by registration charges / development charges / booking money),
  -- NOT a schema restriction — installments may be partially funded by a
  -- payment since 00034/00077, but a discount is never applied to them.
  -- Zeroed entries are dropped; untouched entries are prepended verbatim so
  -- the final plan keeps its original order. After this pass the plan total
  -- equals v_remaining exactly (gross remainders minus the discount), the
  -- authoritative ledger remaining balance.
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
    raise exception 'early_settlement: the active ADJUSTMENT_DISCOUNT (%) exceeds the remaining registration charges, development charges and booking money; the plan cannot be balanced because a settlement discount is never applied to installments (they are funded at their full remaining balance)', v_discount;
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
end $function$
;
