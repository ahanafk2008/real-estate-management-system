-- 00006: bmr_accounts, bmr_properties, installments, development_charges.
--
-- The BMR is the financial unit. It owns one shared 50-installment schedule
-- across all of its plots (REQ 1), the project (REQ 7), the current owner
-- (cache of ownership_history), and the fixed installment terms.
create table public.bmr_accounts (
  id uuid primary key default gen_random_uuid(),
  -- Auto-generated serial integer from bmr_number_seq (starts 100, no max).
  -- Unique, immutable, never reused, never the PK (REQ 4 final).
  bmr_number integer not null default nextval('public.bmr_number_seq'),
  project_id uuid not null references public.projects (id) on delete restrict,
  customer_id uuid not null references public.customers (id) on delete restrict,
  installment_count int not null default 50 check (installment_count between 1 and 50),
  installment_amount numeric(14, 2) not null check (installment_amount > 0),
  status public.bmr_status not null default 'ACTIVE',
  generated_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (cancelled_at is null or status = 'CANCELLED')
);

alter table public.bmr_accounts enable row level security;

create unique index uq_bmr_number on public.bmr_accounts (bmr_number);
create index idx_bmr_customer on public.bmr_accounts (customer_id);
create index idx_bmr_status on public.bmr_accounts (status);
create index idx_bmr_project on public.bmr_accounts (project_id);

-- bmr_properties: the per-plot link of a BMR (one row per plot), carrying the
-- per-plot booking-money term. Renamed from the old `bookings`; it holds NO
-- installment schedule (the schedule is BMR-wide).
create table public.bmr_properties (
  id uuid primary key default gen_random_uuid(),
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  property_id uuid not null references public.properties (id) on delete restrict,
  status public.bmr_property_status not null default 'ACTIVE',
  booking_date date not null,
  booking_money_amount numeric(14, 2) not null check (booking_money_amount > 0),
  booking_money_received numeric(14, 2) not null default 0 check (booking_money_received >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bmr_id, property_id),
  check (booking_money_received <= booking_money_amount)
);

alter table public.bmr_properties enable row level security;

-- A plot can be linked to at most one ACTIVE BMR at a time. Historical links
-- (CANCELLED/COMPLETED) fall out of this index, so a plot may have a chain of
-- past BMR relationships while only one is current.
create unique index uq_active_bp_property on public.bmr_properties (property_id) where status = 'ACTIVE';
create index idx_bp_bmr on public.bmr_properties (bmr_id);
create index idx_bp_property on public.bmr_properties (property_id);
create index idx_bp_status on public.bmr_properties (status);

-- installments: the ONE shared 50-installment schedule per BMR (REQ 1).
-- No due dates exist (REQ 5). paid_amount is a cache maintained exclusively by
-- the allocation/refund transactions; the source of truth is
-- payment_allocations.
create table public.installments (
  id uuid primary key default gen_random_uuid(),
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  installment_no int not null check (installment_no between 1 and 50),
  amount numeric(14, 2) not null check (amount > 0),
  status public.installment_status not null default 'ACTIVE',
  paid_amount numeric(14, 2) not null default 0 check (paid_amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bmr_id, installment_no),
  -- An installment is wholly unpaid or wholly paid (no partial installments).
  check (paid_amount = 0 or paid_amount = amount)
);

alter table public.installments enable row level security;

create index idx_inst_bmr on public.installments (bmr_id);

-- development_charges: multiple separate charges per BMR (REQ 3), optionally
-- attributed to a plot via bmr_property_id. Never merged into installments.
create table public.development_charges (
  id uuid primary key default gen_random_uuid(),
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  bmr_property_id uuid references public.bmr_properties (id) on delete restrict,
  label text,
  amount_due numeric(14, 2) not null check (amount_due > 0),
  paid_amount numeric(14, 2) not null default 0 check (paid_amount >= 0),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'CANCELLED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (paid_amount <= amount_due)
);

alter table public.development_charges enable row level security;

create index idx_dc_bmr on public.development_charges (bmr_id);
create index idx_dc_bmr_property on public.development_charges (bmr_property_id);
