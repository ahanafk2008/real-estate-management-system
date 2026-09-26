-- ---------------------------------------------------------------------------
-- 00077: installments — drop the obsolete all-or-nothing CHECK (partial
-- installment payments, D-2).
--
-- DEFECT (confirmed in an authenticated browser audit of the live database):
--   00006 created the schedule with
--       check (paid_amount = 0 or paid_amount = amount)
--   under the comment "an installment is wholly unpaid or wholly paid". That
--   rule was superseded by the client-confirmed business rule documented in
--   docs/BUSINESS_RULES.md ("A payment can be distributed across installments,
--   including partial amounts: allocations fund each installment's remaining
--   balance (amount - paid) in schedule order, so an installment may be
--   partially paid") and by migration 00034, which relaxed ONLY the function
--   layer: apply_allocation_plan caps each allocation at the installment's
--   remaining balance and no longer demands the full amount. The table CHECK
--   was never dropped, so a legitimate partial allocation — 2,500 against a
--   3,000 installment — still aborted with
--       new row for relation "installments" violates check constraint "installments_check"
--   even though apply_allocation_plan and the record-payment wizard both
--   accept it. Full-installment payments were the only ones that could be
--   recorded.
--
-- FIX (smallest forward change; historical migrations are never edited):
--   * drop the obsolete installments_check;
--   * replace it with the minimum correct invariant, paid_amount <= amount.
--     The lower bound paid_amount >= 0 is already enforced by the column
--     CHECK installments_paid_amount_check (00006), so it is not repeated.
--
-- INVARIANTS THAT REMAIN (nothing is replaced with "no invariant"):
--   * write path — apply_allocation_plan (00034 -> 00070) rejects any amount
--     <= 0 and any amount above (amount - paid_amount), under a `for update`
--     lock on the installment row, so 0 <= paid_amount <= amount always holds;
--   * cache authority — trg_sync_allocation_caches (00036) recomputes
--     paid_amount as the SUM of ACTIVE allocations, and
--     trg_verify_installment_cache (00011) rejects any write that disagrees
--     with the ACTIVE allocation history, so a partial payment stores exactly
--     the partial cache and a reversal (cancel / bounce / refund) lowers it
--     again — never below zero;
--   * lifecycle — installments_guard (00011) keeps schedule identity and
--     amount immutable and still forbids cancelling an installment with
--     paid_amount > 0, and cancel_bmr (00076) only voids zero-paid
--     installments, so a partially paid installment is never cancelled;
--   * BMR ledger — v_bmr_ledger (00015 / 00039) derives paid from ACTIVE
--     allocations and remaining = payable - paid, so a partial payment moves
--     the BMR outstanding balance by exactly the amount paid.
--
-- DISPLAY: a partially paid installment stays "UNPAID" (outstanding > 0) in
-- v_installments_with_payment_state (00050) and in lib/installments/display.ts
-- — the same 0-or-positive-partial model development charges have always used
-- (00051). The historical comment in 00049 and the note in 00056/00070 stating
-- partial installment payment is impossible are superseded by this migration.
--
-- OUT OF SCOPE (documented, deliberately unchanged): the early-settlement
-- discount absorber (00056 -> 00070) still never under-funds INSTALLMENT plan
-- entries, so a discount larger than every registration-charge /
-- development-charge / booking-money remainder is still rejected. That is the
-- 00056 business rule, not a schema restriction.
--
-- Existing rows all satisfy the new constraint (paid_amount is either 0 or the
-- full amount), so the ADD CONSTRAINT validates without a data migration. The
-- statement fails closed if any legacy row ever violated it.
-- ---------------------------------------------------------------------------

-- The obsolete all-or-nothing restriction. Dropped by name so the removal is
-- explicit for every environment that still carries it.
alter table public.installments
  drop constraint if exists installments_check;

-- Minimum correct invariant: an installment can never be over-paid. Guarded so
-- the migration is safe to re-run (ADD CONSTRAINT has no IF NOT EXISTS).
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.installments'::regclass
       and conname = 'installments_paid_within_amount'
  ) then
    alter table public.installments
      add constraint installments_paid_within_amount check (paid_amount <= amount);
  end if;
end $$;
