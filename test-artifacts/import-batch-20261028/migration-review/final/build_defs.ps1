# build_defs.ps1 - build a scratch DB at the pre-00082 schema (all repository
# migrations through 00081 + seed) and dump the exact function definitions that
# 00082/00083 replace. Read-only with respect to the dev database.
#
# Usage: ./test-artifacts/import-batch-20261028/migration-review/final/build_defs.ps1

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$supabase = Join-Path $here '..\..\..\..\supabase' | Resolve-Path | Select-Object -ExpandProperty Path
$out = Join-Path $here 'generated\defs.sql'
$container = 'rems-db-gen'

docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker daemon is not running.' }

$ErrorActionPreference = 'Continue'
docker rm -f $container *> $null 2>&1
$ErrorActionPreference = 'Stop'
docker run -d --name $container -e POSTGRES_PASSWORD=postgres postgres:15 *> $null
if ($LASTEXITCODE -ne 0) { throw 'Failed to start postgres:15' }

$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  docker exec $container pg_isready -U postgres *> $null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 1
}
if (-not $ready) { throw 'postgres did not become ready' }

$schemaFiles = @((Get-ChildItem (Join-Path $supabase 'tests') -Filter '00_harness.sql')) +
               @(Get-ChildItem (Join-Path $supabase 'migrations') -Filter '*.sql' | Sort-Object Name)
foreach ($f in $schemaFiles) {
  docker cp $f.FullName "${container}:/tmp/$($f.Name)" | Out-Null
}
docker cp (Join-Path $supabase 'seed\seed.sql') "${container}:/tmp/seed.sql" | Out-Null

foreach ($f in $schemaFiles) {
  docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f "/tmp/$($f.Name)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Migration failed: $($f.Name)" }
}
docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant all on all functions in schema public to service_role;" | Out-Null
docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "set app.environment='development'" -f /tmp/seed.sql | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Seed failed' }

$functions = @(
  'create_bmr','record_payment','cancel_bmr','create_development_charge',
  'edit_development_charge','create_registration_charge','edit_registration_charge',
  'void_registration_charge','edit_bmr_property_booking_money',
  'edit_installment_schedule','correct_bmr_financials','create_land_registration',
  'generate_installments','link_plot_to_bmr','early_settlement','settle_bmr',
  'bmr_accounts_guard','create_legacy_bmr_header','promote_legacy_bmr_schedule'
)
$list = ($functions | ForEach-Object { "'$_'" }) -join ','
$sql = @"
\pset tuples_only on
\pset format unaligned
select '-- ==== ' || p.proname || ' ====' || E'\n' || pg_get_functiondef(p.oid) || E'\n;'
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ($list)
order by p.proname;
"@
$tmp = Join-Path $here 'generated\dump.sql'
Set-Content -LiteralPath $tmp -Value $sql -Encoding utf8
docker cp $tmp "${container}:/tmp/dump.sql" | Out-Null
docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f /tmp/dump.sql -o /tmp/defs.sql | Out-Null
docker cp "${container}:/tmp/defs.sql" $out | Out-Null

# Inventory that must match the review package.
docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -tA -c "select 'max_migration=' || max(version) from supabase_migrations.schema_migrations; select 'bmr_number_type=' || format_type(atttypid, atttypmod) from pg_attribute where attrelid = 'public.bmr_accounts'::regclass and attname = 'bmr_number'; select 'v_number_integer_functions=' || coalesce(string_agg(proname, ',' order by proname), '') from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'v_number[[:space:]]+integer';" | Write-Host

Write-Host "Definitions written to $out"
