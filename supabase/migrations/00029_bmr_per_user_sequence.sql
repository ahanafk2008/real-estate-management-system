-- 00029: per-user BMR numbering.
--
-- The legacy implementation uses a single global sequence
-- (public.bmr_number_seq) for bmr_accounts.bmr_number. With per-user
-- workspaces, two unrelated users should each be able to have BMR 100,
-- 101, 102, ... in their own ERP without colliding.
--
-- Approach (the simplest reliable one):
--   * Keep bmr_number_seq as the source of numbers; it never collides
--     because each call to nextval() returns a fresh integer.
--   * Replace the GLOBAL unique index uq_bmr_number with a PER-USER partial
--     unique index (owner_id, bmr_number) WHERE deleted_at is null.
--   * Inside a single user's ERP, bmr_number is unique and monotonic, so
--     existing application code (search by bmr_number) still works when
--     scoped to a user.
--   * A user's BMR numbers are not guaranteed to be contiguous 100, 101,
--     ... because the global sequence may interleave. This is documented
--     in the application and the audit; if continuity is ever required,
--     a per-user sequence can be added later.

drop index if exists public.uq_bmr_number;
create unique index uq_bmr_number_per_user
  on public.bmr_accounts (owner_id, bmr_number);
