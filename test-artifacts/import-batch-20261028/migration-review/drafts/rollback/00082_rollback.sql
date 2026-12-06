-- 00082 rollback (DRAFT — REVIEW ONLY).
-- SAFE only while every stored bmr_number is numeric.
-- After any non-numeric value exists, STOP: a text->integer rollback is LOSSY.
-- Restore the pre-migration pg_dump instead (README section 4).

do $$
begin
  if exists (
    select 1 from public.bmr_accounts
     where bmr_number !~ '^[0-9]+$'
  ) then
    raise exception '00082 rollback: a non-numeric bmr_number exists; restore the pre-migration backup instead (type rollback would be lossy)';
  end if;
end $$;

-- 1. Views again (they pin the text type).
drop view if exists public.v_bmr_ledger;
drop view if exists public.v_installments_with_payment_state;
drop view if exists public.v_development_charges_with_payment_state;

-- 2. Column back to integer; restore the original default.
alter table public.bmr_accounts alter column bmr_number drop default;
alter table public.bmr_accounts
  alter column bmr_number type integer using bmr_number::integer;
alter table public.bmr_accounts
  alter column bmr_number set default nextval('public.bmr_number_seq');

-- 3. Remove the 00082 additions.
alter table public.bmr_accounts drop constraint if exists bmr_number_shape;
alter table public.bmr_accounts drop column if exists bmr_number_key;

-- 4. Restore the per-owner exact index (00029 definition).
drop index if exists public.uq_bmr_number_key_per_user;
create unique index uq_bmr_number_per_user
  on public.bmr_accounts (owner_id, bmr_number)
  where deleted_at is null;

-- 5. Views and RPCs: restore the pre-00082 definitions (00039/00050/00051
--    bodies verbatim; create_bmr 4-arg from 00070:652; the nine C2 functions
--    from their latest pre-00082 definitions). GENERATED AT ROLLBACK TIME the
--    same way the forward RPC rewrites are generated.
-- 6. Re-issue function grants per the pre-00082 convention.
