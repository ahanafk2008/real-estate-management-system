-- 00004: profiles, customers, nominees.
--
-- profiles maps 1:1 to auth.users and identifies the acting staff member on
-- every audited operation. Staff are deactivated (is_active = false), never
-- deleted, because audit rows reference them forever.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  full_name text not null,
  role public.user_role not null,
  phone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(trim(full_name)) > 0)
);

alter table public.profiles enable row level security;

create index idx_profiles_role on public.profiles (role);

-- customers: core identity lives here once; BMRs reference it. A customer may
-- own many BMRs and may appear in ownership history after no longer owning
-- anything.
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  father_name text,
  mother_name text,
  date_of_birth date,
  phone text not null,
  alternate_phone text,
  email text,
  nid text,
  address text,
  profession text,
  status public.customer_status not null default 'ACTIVE',
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(trim(phone)) > 0)
);

alter table public.customers enable row level security;

-- NID is unique among live rows only, so a soft-deleted duplicate never blocks
-- re-adding the correct person (restores must not collide).
create unique index idx_customers_nid on public.customers (nid) where deleted_at is null;
create index idx_customers_phone on public.customers (phone);
create index idx_customers_name on public.customers (full_name);

-- nominees: optional (REQ 8). At most one current nominee per customer; zero
-- is allowed, including for previous owners in history.
create table public.nominees (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete restrict,
  full_name text not null,
  relation text not null,
  nid text,
  date_of_birth date,
  phone text,
  address text,
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(trim(relation)) > 0)
);

alter table public.nominees enable row level security;

create unique index idx_nominees_current on public.nominees (customer_id) where deleted_at is null;
