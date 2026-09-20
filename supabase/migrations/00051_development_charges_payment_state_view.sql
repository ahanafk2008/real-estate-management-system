-- 00051: development charges view with computed payment_state and server-side
-- filtering support. Mirrors the installments view architecture (00049/00050).
--
-- payment_state reproduces lib/devcharges/display.ts::devChargePaymentState
-- (the display-layer source of truth, which is NOT changed by this migration):
--   status = CANCELLED          -> CANCELLED   (lifecycle state, not payment state)
--   paid_amount >= amount_due   -> PAID
--   paid_amount > 0             -> PARTIALLY_PAID
--   otherwise                   -> UNPAID
--
-- Unlike installments, PARTIALLY_PAID is a legitimate development-charge state:
-- multiple ACTIVE payment allocations can contribute to one charge, and
-- paid_amount is trigger-maintained from those allocations. amount_due remains
-- the authoritative charge amount.
--
-- outstanding = amount_due - paid_amount (never negative: the table CHECK
-- paid_amount <= amount_due blocks over-payment).
--
-- security_invoker = true (PostgreSQL 15): the view applies the invoker's RLS
-- on the underlying tables (development_charges / bmr_accounts / customers),
-- so no ownership rules are invented or bypassed.
--
-- Safety: no existing view/function/type depends on the name
-- v_development_charges_with_payment_state (verified against the catalog).

create view public.v_development_charges_with_payment_state
with (security_invoker = true)
as
select
  dc.id,
  dc.bmr_id,
  dc.bmr_property_id,
  dc.label,
  dc.amount_due,
  dc.paid_amount,
  dc.amount_due - dc.paid_amount as outstanding,
  dc.status,
  dc.created_at,
  dc.updated_at,
  case
    when dc.status = 'CANCELLED' then 'CANCELLED'
    when dc.paid_amount >= dc.amount_due then 'PAID'
    when dc.paid_amount > 0 then 'PARTIALLY_PAID'
    else 'UNPAID'
  end as payment_state,
  b.bmr_number,
  b.customer_id,
  c.full_name as customer_name
from public.development_charges dc
join public.bmr_accounts b on b.id = dc.bmr_id
join public.customers c on c.id = b.customer_id;
