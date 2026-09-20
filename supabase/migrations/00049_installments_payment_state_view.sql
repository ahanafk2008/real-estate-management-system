-- 00049: installments view with computed payment_state for server-side filtering.
-- The payment state is derived from the authoritative ledger-maintained columns
-- (status, amount, paid_amount) exactly matching lib/installments/display.ts logic.
-- Partial installment payment is impossible (CHECK paid_amount = 0 or paid_amount = amount).
create or replace view public.v_installments_with_payment_state
with (security_invoker = true)
as
select
  i.*,
  case
    when i.status = 'CANCELLED' then 'CANCELLED'
    when i.paid_amount = i.amount then 'PAID'
    else 'UNPAID'
  end as payment_state
from public.installments i;