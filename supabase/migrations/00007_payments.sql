-- 00007: payments, payment_allocations.
--
-- payments are never physically deleted — never even soft-deleted. The only
-- "removals" are CANCELLED / BOUNCED, which keep the row and reverse its
-- allocations. Method-detail requirements follow REQ 6.
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  receipt_number text,
  amount numeric(14, 2) not null check (amount > 0),
  payment_date date not null,
  method public.payment_method not null,
  cheque_number text,
  cheque_date date,
  bank_name text,
  mobile_banking_provider text,
  transaction_reference text,
  notes text,
  status public.payment_status not null default 'ACTIVE',
  bounced_at timestamptz,
  bounce_reason text,
  recorded_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- REQ 6: CHEQUE requires cheque number + bank; MOBILE_BANKING requires
  -- provider + transaction reference; CASH/BANK require no extra detail.
  check (
    (method = 'CHEQUE' and cheque_number is not null and bank_name is not null)
    or method <> 'CHEQUE'
  ),
  check (
    (method = 'MOBILE_BANKING' and mobile_banking_provider is not null and transaction_reference is not null)
    or method <> 'MOBILE_BANKING'
  ),
  check (status <> 'BOUNCED' or bounced_at is not null)
);

alter table public.payments enable row level security;

create index idx_pay_bmr_date on public.payments (bmr_id, payment_date);
create index idx_pay_status on public.payments (status);
-- expression index for receipt / cheque / transaction-reference search
create index idx_pay_ref on public.payments (
  (lower(coalesce(receipt_number, '') || ' ' || coalesce(cheque_number, '') || ' ' || coalesce(transaction_reference, '')))
);

-- payment_allocations: the single, normalized link between a payment and what
-- it pays off. One payment may cover many purposes and many plots of the same
-- BMR (REQ 2, REQ 9). Reversals are paired rows, never deletes.
--
-- Note: the reverse FK to refund_allocations (reversed_by_refund_allocation_id)
-- is added in migration 00008 because the two tables reference each other.
create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete restrict,
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  bmr_property_id uuid references public.bmr_properties (id) on delete restrict,
  allocation_type public.allocation_type not null,
  installment_id uuid references public.installments (id) on delete restrict,
  development_charge_id uuid references public.development_charges (id) on delete restrict,
  amount numeric(14, 2) not null check (amount > 0),
  status public.allocation_status not null default 'ACTIVE',
  reversed_at timestamptz,
  reversed_by_allocation_id uuid references public.payment_allocations (id) on delete restrict,
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- exactly one target type per row:
  check (
    (allocation_type = 'INSTALLMENT' and installment_id is not null and development_charge_id is null)
    or allocation_type <> 'INSTALLMENT'
  ),
  check (
    (allocation_type = 'DEV_CHARGE' and development_charge_id is not null and installment_id is null)
    or allocation_type <> 'DEV_CHARGE'
  ),
  check (
    allocation_type <> 'BOOKING'
    or (bmr_property_id is not null and installment_id is null and development_charge_id is null)
  )
);

alter table public.payment_allocations enable row level security;

-- Hard race guard: at most one ACTIVE allocation per installment, so two
-- concurrent admins can never double-fund an installment (REQ 14 / CASE 12).
-- Reversed/refunded allocations drop out of the index and may be funded again.
create unique index uq_active_installment_alloc on public.payment_allocations (installment_id) where status = 'ACTIVE';
create index idx_alloc_payment on public.payment_allocations (payment_id);
create index idx_alloc_bmr_property on public.payment_allocations (bmr_property_id);
create index idx_alloc_installment on public.payment_allocations (installment_id);
create index idx_alloc_devcharge on public.payment_allocations (development_charge_id);
create index idx_alloc_status on public.payment_allocations (status);
