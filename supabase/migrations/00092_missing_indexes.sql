-- 00092: add missing indexes for query performance
--
-- Identified from audit findings 3.3, 4.2:
-- 1. bmr_properties(booking_date) — for date-range queries
-- 2. payment_allocations(bmr_id, allocation_type, status) — composite for ledger calculations

-- Index for bmr_properties date-range queries (booking money by date)
create index if not exists idx_bmr_properties_booking_date
  on public.bmr_properties (booking_date);

-- Composite index for payment_allocations ledger calculations
-- Covers: getLedger, apply_allocation_plan, refund_payment, cancel_bmr
create index if not exists idx_alloc_bmr_type_status
  on public.payment_allocations (bmr_id, allocation_type, status);

-- Additional useful indexes for common query patterns

-- payment_allocations by payment_id + status (for payment cancellation/refund)
create index if not exists idx_alloc_payment_status
  on public.payment_allocations (payment_id, status);

-- installments by bmr_id + status (for ledger and schedule operations)
create index if not exists idx_inst_bmr_status
  on public.installments (bmr_id, status);

-- development_charges by bmr_id + status
create index if not exists idx_dc_bmr_status
  on public.development_charges (bmr_id, status);

-- registration_charges by bmr_id + status
create index if not exists idx_rc_bmr_status
  on public.registration_charges (bmr_id, status);

-- refund_allocations by refund_id (for cancel_refund)
create index if not exists idx_refund_alloc_refund
  on public.refund_allocations (refund_id);

-- ownership_history by bmr_id (for transfer_ownership)
create index if not exists idx_oh_bmr
  on public.ownership_history (bmr_id);

-- bmr_properties by bmr_id + status (for cancel_bmr, early_settlement)
create index if not exists idx_bp_bmr_status
  on public.bmr_properties (bmr_id, status);

-- payments by bmr_id + status (for ledger)
create index if not exists idx_pay_bmr_status
  on public.payments (bmr_id, status);

-- comment on migration 00092 is 'Add missing indexes for query performance (booking_date, ledger calculations)';
