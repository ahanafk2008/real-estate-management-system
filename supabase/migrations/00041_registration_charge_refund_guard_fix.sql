-- 00041: registration_charges_guard — stop blocking the allocation ledger's own
-- nested cache-sync write.
--
-- REG_CHARGE refunds (refund_payment), payment cancellations (cancel_payment),
-- cheque bounces (bounce_cheque) and payment edits (edit_payment) all reverse
-- payment_allocations. The sync_allocation_caches trigger (AFTER UPDATE OF
-- status, ... on payment_allocations, from 00036) then legitimately DECREASES
-- registration_charges.paid_amount to the recomputed sum of ACTIVE
-- allocations. The previous guard blocked every decrease unconditionally, so
-- that nested ledger-maintenance update itself raised
-- 'registration_charges: paid_amount can only be maintained by the allocation
-- ledger' — the very write the message names as the only sanctioned one
-- (e.g. a full refund of a Registration Charge allocation on
-- /financial/refunds/new failed with this error).
--
-- pg_trigger_depth() >= 2 identifies a write performed from inside another
-- trigger (here: sync_allocation_caches fired by the allocation reversal) —
-- the allocation-ledger maintenance path. Top-level writes (PostgREST, SQL
-- editor, SECURITY DEFINER function bodies) fire the guard at depth 1 and
-- remain blocked from decreasing paid_amount.
--
-- Nothing else changes. trg_verify_registration_charge_cache (AFTER UPDATE OF
-- paid_amount, 00036) still authoritatively validates the final value against
-- the sum of ACTIVE allocations for every write, ledger-maintained or not.
-- Every other guard rule below is preserved verbatim from 00036: identity
-- immutability, CANCELLED no-revival / no-edit, no-void-when-paid,
-- amount >= paid_amount, and updated_by stamping.

create or replace function public.registration_charges_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.bmr_id is distinct from old.bmr_id
       or new.created_by is distinct from old.created_by then
      raise exception 'registration_charges: charge identity is immutable';
    end if;
    if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
      raise exception 'registration_charges: a voided charge cannot be reactivated';
    end if;
    if old.status = 'CANCELLED' then
      raise exception 'registration_charges: a voided charge cannot be edited';
    end if;
    if new.status = 'CANCELLED' and old.paid_amount > 0 then
      raise exception 'registration_charges: a charge with recorded payments cannot be voided; reverse its allocations first';
    end if;
    -- A decrease of paid_amount is only sanctioned by the allocation ledger's
    -- own cache-sync write, which runs nested inside the payment_allocations
    -- triggers (pg_trigger_depth() >= 2). Direct/top-level writes
    -- (pg_trigger_depth() < 2) remain blocked.
    if new.paid_amount < old.paid_amount and pg_trigger_depth() < 2 then
      raise exception 'registration_charges: paid_amount can only be maintained by the allocation ledger';
    end if;
    if new.amount < new.paid_amount then
      raise exception 'registration_charges: amount (%) cannot go below the already-paid amount (%); use the controlled correction/refund workflow', new.amount, new.paid_amount;
    end if;
    -- Stamp the actor for direct writes; the edit function sets it explicitly.
    if new.updated_by is null then
      new.updated_by := auth.uid();
    end if;
  end if;
  return new;
end $$;
