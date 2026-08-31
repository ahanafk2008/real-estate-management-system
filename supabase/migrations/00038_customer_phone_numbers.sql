-- 00038: customer_phone_numbers table
-- Normalized phone numbers for customers, supporting multiple phones per customer.
-- Migrates existing customers.phone and customers.alternate_phone data.

-- Create the new phone numbers table
create table public.customer_phone_numbers (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  phone_number text not null,
  label text, -- e.g. 'Mobile', 'Home', 'Work'
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(trim(phone_number)) > 0)
);

alter table public.customer_phone_numbers enable row level security;

-- Index for efficient lookups by customer
create index idx_customer_phone_numbers_customer_id on public.customer_phone_numbers (customer_id);
-- Index for searching by phone number
create index idx_customer_phone_numbers_phone on public.customer_phone_numbers (phone_number);
-- Ensure at most one primary phone per customer (partial unique index)
create unique index idx_customer_phone_numbers_primary on public.customer_phone_numbers (customer_id) where is_primary;

-- RLS policies for customer_phone_numbers (per-user ownership, mirroring 00022)
-- Ownership follows the parent customers row: a user can read/insert/update/delete
-- only the phone numbers of customers they own (customers.owner_id = auth.uid()).
create policy customer_phone_numbers_select_own on public.customer_phone_numbers
  for select using (
    exists (
      select 1 from public.customers c
      where c.id = customer_phone_numbers.customer_id
        and c.owner_id = auth.uid()
    )
  );

create policy customer_phone_numbers_insert_own on public.customer_phone_numbers
  for insert with check (
    exists (
      select 1 from public.customers c
      where c.id = customer_phone_numbers.customer_id
        and c.owner_id = auth.uid()
    )
  );

create policy customer_phone_numbers_update_own on public.customer_phone_numbers
  for update using (
    exists (
      select 1 from public.customers c
      where c.id = customer_phone_numbers.customer_id
        and c.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.customers c
      where c.id = customer_phone_numbers.customer_id
        and c.owner_id = auth.uid()
    )
  );

create policy customer_phone_numbers_delete_own on public.customer_phone_numbers
  for delete using (
    exists (
      select 1 from public.customers c
      where c.id = customer_phone_numbers.customer_id
        and c.owner_id = auth.uid()
    )
  );

-- Migrate existing phone data from customers table
-- Insert primary phone as primary, alternate phone as non-primary
insert into public.customer_phone_numbers (customer_id, phone_number, label, is_primary, created_at)
select
  id as customer_id,
  phone as phone_number,
  'Primary' as label,
  true as is_primary,
  created_at
from public.customers
where phone is not null and trim(phone) <> '';

insert into public.customer_phone_numbers (customer_id, phone_number, label, is_primary, created_at)
select
  id as customer_id,
  alternate_phone as phone_number,
  'Alternate' as label,
  false as is_primary,
  created_at
from public.customers
where alternate_phone is not null and trim(alternate_phone) <> ''
  and alternate_phone not in (
    select phone from public.customers c2 where c2.id = customers.id and c2.phone = customers.alternate_phone
  );

-- Make customers.phone nullable (remove NOT NULL constraint and check constraint)
-- First drop the check constraint
alter table public.customers drop constraint if exists customers_phone_check;

-- Then make phone nullable
alter table public.customers alter column phone drop not null;

-- Note: We retain customers.phone and customers.alternate_phone columns for backward compatibility
-- during the transition period. They will be deprecated but not removed to avoid breaking
-- any existing queries or views that may reference them directly.
-- The new customer_phone_numbers table is now the authoritative source.