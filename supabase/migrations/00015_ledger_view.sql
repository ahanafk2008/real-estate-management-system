-- 00015: canonical ledger / balance views (Stage 3.5 audit #12, #15).
--
-- The application must never re-derive money figures manually; these views are
-- the single source for balances, computed from the authoritative ledger
-- (payments + payment_allocations + refunds + refund_allocations) plus the
-- obligation terms (installments / development_charges / bmr_properties).
--
-- Reconstruction rules (FINANCIAL_RULES section 14):
--   * payable  = Σ non-CANCELLED booking-money terms
--              + Σ non-CANCELLED development charges
--              + Σ non-CANCELLED installments
--                (cancelled obligations are excluded so a cancelled BMR
--                 reconstructs to a zero balance, never a phantom debt)
--   * paid     = Σ ACTIVE payment_allocations of the BMR
--                (refunded / cancelled / bounced allocations are REVERSED and
--                 therefore excluded, so paid is already net of refunds)
--   * remaining= payable − paid  (never negative: caps block over-payment)
--
-- security_invoker = true (PostgreSQL 15): the views apply the invoker's RLS
-- on the underlying tables, so anon sees nothing and staff see exactly what
-- the RLS policies allow.

create or replace view public.v_bmr_ledger
with (security_invoker = true)
as
select
  b.id                                   as bmr_id,
  b.bmr_number,
  b.project_id,
  b.customer_id,
  b.status                               as bmr_status,
  b.installment_count,
  b.installment_amount,
  coalesce((
    select sum(bp.booking_money_amount)
      from public.bmr_properties bp
     where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
  ), 0)                                  as booking_money_payable,
  coalesce((
    select sum(dc.amount_due)
      from public.development_charges dc
     where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
  ), 0)                                  as dev_charges_payable,
  coalesce((
    select sum(i.amount)
      from public.installments i
     where i.bmr_id = b.id and i.status <> 'CANCELLED'
  ), 0)                                  as installments_payable,
  coalesce((
    select sum(bp.booking_money_amount)
      from public.bmr_properties bp
     where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
  ), 0)
  + coalesce((
    select sum(dc.amount_due)
      from public.development_charges dc
     where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
  ), 0)
  + coalesce((
    select sum(i.amount)
      from public.installments i
     where i.bmr_id = b.id and i.status <> 'CANCELLED'
  ), 0)                                  as total_payable,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE'
  ), 0)                                  as total_paid,
  (
      coalesce((
        select sum(bp.booking_money_amount)
          from public.bmr_properties bp
         where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
      ), 0)
      + coalesce((
        select sum(dc.amount_due)
          from public.development_charges dc
         where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
      ), 0)
      + coalesce((
        select sum(i.amount)
          from public.installments i
         where i.bmr_id = b.id and i.status <> 'CANCELLED'
      ), 0)
    )
  - coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE'
  ), 0)                                  as remaining,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
      join public.installments ii on ii.id = pa.installment_id
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'INSTALLMENT'
  ), 0)                                  as installments_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'DEV_CHARGE'
  ), 0)                                  as dev_charges_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'BOOKING'
  ), 0)                                  as booking_money_paid
from public.bmr_accounts b;

-- Per-payment refund summary: what the application reads instead of manually
-- subtracting refunds from payments.
create or replace view public.v_payment_refunds
with (security_invoker = true)
as
select
  p.id                                   as payment_id,
  p.bmr_id,
  p.receipt_number,
  p.amount                               as payment_amount,
  p.status                               as payment_status,
  coalesce(sum(r.amount) filter (where r.status = 'ACTIVE'), 0) as refunded_amount,
  p.amount - coalesce(sum(r.amount) filter (where r.status = 'ACTIVE'), 0) as net_received
from public.payments p
left join public.refunds r on r.payment_id = p.id
group by p.id, p.bmr_id, p.receipt_number, p.amount, p.status;

-- Per-BMR refund summary (all payments).
create or replace view public.v_bmr_refunds
with (security_invoker = true)
as
select
  r.bmr_id,
  sum(r.amount) filter (where r.status = 'ACTIVE')  as refunded_amount,
  count(*) filter (where r.status = 'ACTIVE')       as active_refund_count,
  sum(r.amount)                                     as refunded_amount_all_time,
  count(*)                                          as refund_count_all_time
from public.refunds r
group by r.bmr_id;
