-- 00050: extend installments view with BMR/customer fields, outstanding, and payment_priority
-- for server-side sorting and filtering. Preserves security_invoker = true and all RLS behavior.
-- The view now exposes all columns needed by the global Installments page in a single query.
-- DROP + CREATE required because CREATE OR REPLACE VIEW cannot change column order.

drop view if exists public.v_installments_with_payment_state;

create view public.v_installments_with_payment_state
with (security_invoker = true)
as
select
  i.id,
  i.bmr_id,
  i.installment_no,
  i.amount,
  i.paid_amount,
  i.amount - i.paid_amount as outstanding,
  i.status,
  i.created_at,
  i.updated_at,
  case
    when i.status = 'CANCELLED' then 'CANCELLED'
    when i.paid_amount >= i.amount then 'PAID'
    else 'UNPAID'
  end as payment_state,
  case
    when i.status = 'CANCELLED' then 2
    when i.paid_amount >= i.amount then 1
    else 0
  end as payment_priority,
  b.bmr_number,
  b.customer_id,
  c.full_name as customer_name
from public.installments i
join public.bmr_accounts b on b.id = i.bmr_id
join public.customers c on c.id = b.customer_id;