\pset pager off
\pset footer off

-- Record the forward migration in the disposable clone's migration history.
-- 00086 is already recorded. 00087 was applied by the earlier test harness and
-- is intentionally left as-is; 00088 is the migration under test here.
begin;

insert into supabase_migrations.schema_migrations (version, name, statements)
values ('00088', 'import_account_level_booking_amount', null)
on conflict (version) do update set name = excluded.name;

\echo '=== MIGRATION HISTORY 00084+ ==='
select version, name
  from supabase_migrations.schema_migrations
 where version >= '00084'
 order by version;

commit;
