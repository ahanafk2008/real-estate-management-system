-- 00028: convert global unique constraints to per-user where appropriate.
--
-- Decision matrix:
--   customers.nid          -> per user (a single NID identifies a single human;
--                             two unrelated users may legitimately have different
--                             people with the same NID, but inside one user's
--                             ERP the NID should be unique among live rows)
--   projects.name          -> per user (project names are user-ergonomic)
--   properties(plot in project) -> unchanged; already inside a single user
--   bmr_accounts.bmr_number-> per user (see 00029; per-user partial unique
--                             index replaces the global one)
--   land_registrations.deed_number -> unchanged (a deed number is a public
--                             legal identifier and must remain globally unique)
--   uq_active_bp_property  -> unchanged (already inside a single project/user)
--   uq_active_installment_alloc -> unchanged (already inside a single BMR/user)

-- customers.nid
drop index if exists public.idx_customers_nid;
create unique index idx_customers_nid_per_user
  on public.customers (owner_id, nid)
  where deleted_at is null and nid is not null;

-- projects.name
drop index if exists public.idx_projects_name;
create unique index idx_projects_name_per_user
  on public.projects (owner_id, name)
  where deleted_at is null;
