-- 00008: refunds, refund_allocations, and the circular FK back onto
-- payment_allocations.
--
-- A refund is a proper financial reversal (REQ 12), never a delete of the
-- original payment. refund_allocations point at the specific
-- payment_allocations being reversed so original + refund are fully
-- reconstructable.
create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  payment_id uuid not null references public.payments (id) on delete restrict,
  amount numeric(14, 2) not null check (amount > 0),
  refund_date date not null,
  method public.payment_method not null,
  cheque_number text,
  cheque_date date,
  bank_name text,
  mobile_banking_provider text,
  transaction_reference text,
  reason text not null,
  status public.refund_status not null default 'ACTIVE',
  approved_by uuid not null references public.profiles (id) on delete restrict,
  recorded_by uuid not null references public.profiles (id) on delete restrict,
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (method = 'CHEQUE' and cheque_number is not null and bank_name is not null)
    or method <> 'CHEQUE'
  ),
  check (
    (method = 'MOBILE_BANKING' and mobile_banking_provider is not null and transaction_reference is not null)
    or method <> 'MOBILE_BANKING'
  ),
  check (cancelled_at is null or status = 'CANCELLED')
);

alter table public.refunds enable row level security;

create index idx_refund_bmr on public.refunds (bmr_id);
create index idx_refund_payment on public.refunds (payment_id);
create index idx_refund_date on public.refunds (refund_date);
create index idx_refund_status on public.refunds (status);

create table public.refund_allocations (
  id uuid primary key default gen_random_uuid(),
  refund_id uuid not null references public.refunds (id) on delete restrict,
  payment_allocation_id uuid not null references public.payment_allocations (id) on delete restrict,
  amount numeric(14, 2) not null check (amount > 0),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'REVERSED')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.refund_allocations enable row level security;

create index idx_ra_refund on public.refund_allocations (refund_id);
create index idx_ra_allocation on public.refund_allocations (payment_allocation_id);

-- Circular reference: a reversed payment_allocation points at the refund line
-- that reversed it, so the refund chain is independently reconstructable.
alter table public.payment_allocations
  add column reversed_by_refund_allocation_id uuid references public.refund_allocations (id) on delete restrict;

-- Every REVERSED allocation must carry a reversal pointer (generic reversal
-- pair, or the refund line that reversed it).
alter table public.payment_allocations
  add constraint chk_alloc_reversed_pointer
  check (
    status <> 'REVERSED'
    or reversed_by_allocation_id is not null
    or reversed_by_refund_allocation_id is not null
  );
