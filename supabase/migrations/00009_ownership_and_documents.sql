-- 00009: ownership_history, customer_documents, bmr_documents.
--
-- Ownership is a sequence of period rows. Previous owners are never erased;
-- exactly one period is open (valid_to IS NULL = current owner). The partial
-- unique index guarantees at most one current owner per BMR.
create table public.ownership_history (
  id uuid primary key default gen_random_uuid(),
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  owner_customer_id uuid not null references public.customers (id) on delete restrict,
  valid_from timestamptz not null,
  valid_to timestamptz,
  reason text,
  performed_by uuid not null references public.profiles (id) on delete restrict,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_to is null or valid_to > valid_from)
);

alter table public.ownership_history enable row level security;

create unique index uq_current_owner on public.ownership_history (bmr_id) where valid_to is null;
create index idx_own_bmr on public.ownership_history (bmr_id);
create index idx_own_owner on public.ownership_history (owner_customer_id);

-- customer_documents / bmr_documents: metadata + references for files kept in
-- Supabase Storage (PostgreSQL never stores the binary blob). Supported types
-- are JPG/PNG/PDF up to 5 MB. Versioning: a replacement is a NEW row with
-- version = previous + 1; the old row's is_current flips to false; the old
-- file stays in Storage (nothing is overwritten or deleted).
create table public.customer_documents (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete restrict,
  document_type public.document_type_customer not null,
  storage_key text not null,
  original_filename text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'application/pdf')),
  file_size_bytes int not null check (file_size_bytes > 0 and file_size_bytes <= 5242880),
  version int not null default 1,
  is_current boolean not null default true,
  uploaded_by uuid not null references public.profiles (id) on delete restrict,
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.customer_documents enable row level security;

create unique index uq_cust_doc_current on public.customer_documents (customer_id, document_type) where is_current;
create index idx_cust_doc_customer on public.customer_documents (customer_id);

create table public.bmr_documents (
  id uuid primary key default gen_random_uuid(),
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  ownership_history_id uuid references public.ownership_history (id) on delete restrict,
  document_type public.document_type_bmr not null,
  storage_key text not null,
  original_filename text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'application/pdf')),
  file_size_bytes int not null check (file_size_bytes > 0 and file_size_bytes <= 5242880),
  version int not null default 1,
  is_current boolean not null default true,
  uploaded_by uuid not null references public.profiles (id) on delete restrict,
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.bmr_documents enable row level security;

create unique index uq_bmr_doc_current on public.bmr_documents (bmr_id, document_type) where is_current;
create index idx_bmr_doc_bmr on public.bmr_documents (bmr_id);
create index idx_bmr_doc_ownership on public.bmr_documents (ownership_history_id);
