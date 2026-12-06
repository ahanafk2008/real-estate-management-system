-- 00084 rollback (DRAFT — REVIEW ONLY).
-- SAFE only while no NULL price exists — SET NOT NULL fails by design if one
-- does (it would have to invent a value).

do $$
begin
  if exists (select 1 from public.properties where price is null) then
    raise exception '00084 rollback: properties.price contains NULL; set explicit prices first or restore the backup';
  end if;
end $$;

alter table public.properties
  alter column price set not null,
  alter column price set default 0;

-- The check (price >= 0) constraint was never dropped — nothing else to
-- restore. No view/RPC was changed by 00084.

-- Application-side rollback (only if the app changes were already made):
-- revert the Money/formatTaka null handling, the form optionality, and the
-- regenerated types — listed in area-3 section 3.
