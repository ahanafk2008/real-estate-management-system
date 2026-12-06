-- ============================================================================
-- 00084 rollback — properties.price NOT NULL DEFAULT 0 again.
--
-- SAFE only while no NULL price exists. A NULL means "not stated"; restoring
-- NOT NULL would have to invent a value. After NULL prices exist, set them
-- explicitly or restore the pre-migration backup.
-- ============================================================================

do $$
begin
  if exists (select 1 from public.properties where price is null) then
    raise exception '00084 rollback: NULL prices exist; set them explicitly or restore the pre-migration backup (SET NOT NULL would invent values)';
  end if;
end $$;

alter table public.properties alter column price set default 0;
alter table public.properties alter column price set not null;

-- The price >= 0 CHECK is unchanged by 00084 and stays.
