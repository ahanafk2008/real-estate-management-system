-- 00020: introduce per-user ownership at the root tables.
--
-- Goal: every user's ERP data is owned by exactly one auth.users row, and
-- the ownership is materialized as an `owner_id` column on the root tables
-- so RLS policies can be a single, fast predicate (`owner_id = auth.uid()`)
-- instead of a chain of joins.
--
-- Root tables that get their own column:
--   projects, properties, customers, bmr_accounts, land_registrations,
--   audit_logs, deleted_records.
--
-- Derived tables (nominees, bmr_properties, installments, development_charges,
-- payments, payment_allocations, refunds, refund_allocations, ownership_history,
-- customer_documents, bmr_documents) inherit ownership through their parent FK
-- and their RLS policies (00022) verify it with a subquery. They do NOT need a
-- column.
--
-- Backfill strategy:
--   * The development seed uses two fixed profile ids (000...001 admin,
--     000...002 staff). All existing rows belong to the dev admin.
--   * In an empty production database there are no rows to backfill.
--   * The backfill is deterministic and idempotent: every existing business
--     row gets owner_id = the dev admin (uuid '00000000-0000-0000-0000-000000000001').
--     If that profile is absent for any reason, the migration aborts.

do $$
declare
  v_dev_admin constant uuid := '00000000-0000-0000-0000-000000000001';
  v_dev_admin_exists boolean;
begin
  select exists(select 1 from public.profiles where id = v_dev_admin) into v_dev_admin_exists;
  if not v_dev_admin_exists then
    -- Production: nothing to backfill; just allow the columns to be NULL for
    -- now and the NOT NULL constraint added below will fail loudly if there
    -- are rows. This is the intended behavior — refuse to ship a database
    -- with orphan data.
    raise notice 'owner_id backfill: dev admin profile not present (likely fresh production); rows will be checked individually';
  end if;

  ---------------------------------------------------------------------------
  -- projects
  ---------------------------------------------------------------------------
  alter table public.projects add column if not exists owner_id uuid references public.profiles(id) on delete cascade;
  if v_dev_admin_exists then
    update public.projects set owner_id = v_dev_admin where owner_id is null;
  end if;
  alter table public.projects alter column owner_id set not null;
  create index if not exists idx_projects_owner on public.projects(owner_id);

  ---------------------------------------------------------------------------
  -- properties
  ---------------------------------------------------------------------------
  alter table public.properties add column if not exists owner_id uuid references public.profiles(id) on delete cascade;
  if v_dev_admin_exists then
    update public.properties set owner_id = v_dev_admin where owner_id is null;
  end if;
  alter table public.properties alter column owner_id set not null;
  create index if not exists idx_properties_owner on public.properties(owner_id);

  ---------------------------------------------------------------------------
  -- customers
  ---------------------------------------------------------------------------
  alter table public.customers add column if not exists owner_id uuid references public.profiles(id) on delete cascade;
  if v_dev_admin_exists then
    update public.customers set owner_id = v_dev_admin where owner_id is null;
  end if;
  alter table public.customers alter column owner_id set not null;
  create index if not exists idx_customers_owner on public.customers(owner_id);

  ---------------------------------------------------------------------------
  -- bmr_accounts
  ---------------------------------------------------------------------------
  alter table public.bmr_accounts add column if not exists owner_id uuid references public.profiles(id) on delete cascade;
  if v_dev_admin_exists then
    update public.bmr_accounts set owner_id = v_dev_admin where owner_id is null;
  end if;
  alter table public.bmr_accounts alter column owner_id set not null;
  create index if not exists idx_bmr_accounts_owner on public.bmr_accounts(owner_id);

  ---------------------------------------------------------------------------
  -- land_registrations
  ---------------------------------------------------------------------------
  alter table public.land_registrations add column if not exists owner_id uuid references public.profiles(id) on delete cascade;
  if v_dev_admin_exists then
    update public.land_registrations set owner_id = v_dev_admin where owner_id is null;
  end if;
  alter table public.land_registrations alter column owner_id set not null;
  create index if not exists idx_land_registrations_owner on public.land_registrations(owner_id);

  ---------------------------------------------------------------------------
  -- audit_logs
  --
  -- The actor_id column is kept (it identifies who performed the action,
  -- which may equal owner_id in this product, but is preserved for future
  -- staff/admin modeling). owner_id identifies whose ERP the action belongs
  -- to, which is what RLS scopes on.
  ---------------------------------------------------------------------------
  alter table public.audit_logs add column if not exists owner_id uuid references public.profiles(id) on delete cascade;
  if v_dev_admin_exists then
    update public.audit_logs set owner_id = v_dev_admin where owner_id is null;
  end if;
  alter table public.audit_logs alter column owner_id set not null;
  create index if not exists idx_audit_logs_owner on public.audit_logs(owner_id);

  ---------------------------------------------------------------------------
  -- deleted_records
  ---------------------------------------------------------------------------
  alter table public.deleted_records add column if not exists owner_id uuid references public.profiles(id) on delete cascade;
  if v_dev_admin_exists then
    update public.deleted_records set owner_id = v_dev_admin where owner_id is null;
  end if;
  alter table public.deleted_records alter column owner_id set not null;
  create index if not exists idx_deleted_records_owner on public.deleted_records(owner_id);
end $$;
