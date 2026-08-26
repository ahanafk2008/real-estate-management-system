-- 00021: make owner_id immutable on bmr_accounts, and default-fill on insert
-- for the root tables.
--
-- Why a default? The application uses SECURITY DEFINER functions for the
-- financial mutations, so the default is a defense-in-depth: even if a future
-- code path tries to insert a bmr_accounts row without an owner_id, the row
-- is automatically bound to the authenticated session.
--
-- The bmr_accounts_guard trigger (00011) is extended to include owner_id
-- in the immutable-after-creation set, so it cannot be re-pointed at
-- another user.

-- Default to auth.uid() so any direct INSERT that omits owner_id is bound to
-- the caller. SECURITY DEFINER functions must still pass owner_id explicitly
-- because the actor inside the function is the function owner, not the user.
alter table public.projects
  alter column owner_id set default auth.uid();
alter table public.properties
  alter column owner_id set default auth.uid();
alter table public.customers
  alter column owner_id set default auth.uid();
alter table public.bmr_accounts
  alter column owner_id set default auth.uid();
alter table public.land_registrations
  alter column owner_id set default auth.uid();
alter table public.audit_logs
  alter column owner_id set default auth.uid();
alter table public.deleted_records
  alter column owner_id set default auth.uid();

-- Extend the bmr_accounts immutability guard to include owner_id.
-- We recreate the trigger function with the new check; the trigger name
-- stays the same so we don't need to re-grant.
create or replace function public.bmr_accounts_guard() returns trigger
language plpgsql as $$
begin
  if new.bmr_number is distinct from old.bmr_number
     or new.generated_at is distinct from old.generated_at
     or new.installment_count is distinct from old.installment_count
     or new.installment_amount is distinct from old.installment_amount then
    raise exception 'bmr_accounts: business identity and installment terms are immutable after creation';
  end if;
  if new.owner_id is distinct from old.owner_id then
    raise exception 'bmr_accounts: owner_id is immutable; a BMR cannot be transferred between users';
  end if;
  if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
    raise exception 'bmr_accounts: a cancelled BMR cannot be reactivated';
  end if;
  if new.status = 'ACTIVE' and new.cancelled_at is not null then
    raise exception 'bmr_accounts: an ACTIVE BMR cannot carry a cancellation timestamp';
  end if;
  return new;
end $$;
