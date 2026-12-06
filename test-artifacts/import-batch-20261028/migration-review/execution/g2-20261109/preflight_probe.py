import json
import subprocess

ACTOR = "9bcc66d6-997a-4672-8f7a-0d0f55630472"
COMPANY = "bbb0618c-60f7-4f16-8d1d-66c7b1e0008c"

sql = f"""
\\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'actor', (select jsonb_build_object('id',p.id,'full_name',p.full_name,'role',p.role,'company_id',p.company_id,'is_active',p.is_active)
            from public.profiles p where p.id='{ACTOR}'),
  'company', (select jsonb_build_object('id',o.id,'name',o.name) from public.organizations o where o.id='{COMPANY}'),
  'staging', jsonb_build_object(
     'batches',(select count(*) from public.import_batches),
     'records',(select count(*) from public.import_records),
     'runs',(select count(*) from public.import_runs)),
  'migration_00086', exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname='import_batch_payload_hash'),
  'schema', jsonb_build_object(
     'bmr_number_type',(select format_type(a.atttypid,a.atttypmod) from pg_attribute a join pg_class c on c.oid=a.attrelid
        where c.relname='bmr_accounts' and a.attname='bmr_number'),
     'schedule_source',exists(select 1 from pg_attribute a join pg_class c on c.oid=a.attrelid
        where c.relname='bmr_accounts' and a.attname='schedule_source'),
     'price_notnull',(select a.attnotnull from pg_attribute a join pg_class c on c.oid=a.attrelid
        where c.relname='properties' and a.attname='price'))
));
"""
p = subprocess.run(
    ["docker", "exec", "-i", "supabase_db_real-estate-management-system",
     "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
    input=sql.encode("utf-8"), capture_output=True,
)
out = p.stdout.decode("utf-8", "replace").strip()
print(out)
print(p.stderr.decode("utf-8", "replace").strip())
