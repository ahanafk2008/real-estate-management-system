# run_prereq_rollback_check.ps1 — verify 00080/00081 rollback + re-apply.
#
# Builds a throwaway postgres:15 database from the COMPLETE chain
# (00001-00081 + final 00082-00086), then:
#   1. verifies the 00080/00081 guards are present;
#   2. applies final/rollback/00080_rollback.sql and 00081_rollback.sql;
#   3. verifies the trigger/function are gone and the prior 00070 policies are
#      restored (no deleted_at / CANCELLED guard);
#   4. re-applies 00080/00081 and verifies the guards are restored.
#
# It never touches the local development database. Only the throwaway
# container named below is created and removed.

$ErrorActionPreference = 'Continue'
$here    = $PSScriptRoot
$repo    = (Resolve-Path (Join-Path $here '..\..\..')).Path
$migDir  = Join-Path $repo 'supabase\migrations'
$testDir = Join-Path $repo 'supabase\tests'
$seed    = Join-Path $repo 'supabase\seed\seed.sql'
$finalDir = Join-Path $here 'final'
$rollbackDir = Join-Path $finalDir 'rollback'
$container = 'rems-db-prereq-rb'
$csvPath = Join-Path $here 'prereq-rollback-results.csv'
$logPath = Join-Path $here 'prereq-rollback.log'

$script:rows = New-Object System.Collections.Generic.List[object]
$script:pass = $true

function Add-Result([string]$label, [string]$actual, [string]$expected) {
  $status = if ($actual -eq $expected) { 'PASS' } else { 'FAIL' }
  if ($status -eq 'FAIL') { $script:pass = $false }
  $script:rows.Add([pscustomobject]@{ Check = $label; Status = $status; Expected = $expected; Actual = $actual })
  Write-Host ("{0}: {1} (expected '{2}', got '{3}')" -f $label, $status, $expected, $actual)
}

function Q([string]$sql) {
  $out = docker exec $container psql -U postgres -d postgres -tA -c $sql 2>&1
  if ($LASTEXITCODE -ne 0) { throw "psql failed: $sql`n$out" }
  return ($out | Out-String).Trim()
}

function Apply-File([string]$path) {
  $name = Split-Path $path -Leaf
  docker cp $path "${container}:/tmp/$name" | Out-Null
  $out = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f "/tmp/$name" 2>&1
  if ($LASTEXITCODE -ne 0) { throw "apply failed: $name`n$out" }
}

# -- start throwaway DB -------------------------------------------------------
docker rm -f $container 2>$null | Out-Null
docker run -d --name $container -e POSTGRES_PASSWORD=postgres postgres:15 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) { throw "failed to start $container" }
$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  docker exec $container pg_isready -U postgres *> $null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 1
}
if (-not $ready) { throw "$container did not become ready" }

try {
  # -- build schema + seed ----------------------------------------------------
  $migrations = @()
  $migrations += @(Get-ChildItem $migDir -Filter '*.sql' | Sort-Object Name)
  $migrations += @(Get-ChildItem $finalDir -Filter '*.sql' | Where-Object { $_.Name -match '^0008[2-6]_' } | Sort-Object Name)

  docker cp (Join-Path $testDir '00_harness.sql') "${container}:/tmp/00_harness.sql" | Out-Null
  foreach ($m in $migrations) { docker cp $m.FullName "${container}:/tmp/$($m.Name)" | Out-Null }
  docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f '/tmp/00_harness.sql' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'harness failed' }
  foreach ($m in $migrations) {
    docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f "/tmp/$($m.Name)" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "migration failed: $($m.Name)" }
  }
  docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant all on all functions in schema public to service_role;" | Out-Null
  docker cp $seed "${container}:/tmp/seed.sql" | Out-Null
  docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "set app.environment='development'" -f '/tmp/seed.sql' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'seed failed' }

  # -- 1. guards present ------------------------------------------------------
  Add-Result '00080 trigger present' (Q "select count(*) from pg_trigger where tgname='trg_land_registrations_deed_guard' and not tgisinternal;") '1'
  Add-Result '00080 function present' (Q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='land_registrations_deed_guard';") '1'
  Add-Result '00081 customer policy guarded' (Q "select case when coalesce(with_check,'') ilike '%deleted_at%' then 'guarded' else 'unguarded' end from pg_policies where schemaname='public' and tablename='customer_documents' and policyname='customer_documents_insert_own';") 'guarded'
  Add-Result '00081 bmr policy guarded' (Q "select case when coalesce(with_check,'') ilike '%CANCELLED%' then 'guarded' else 'unguarded' end from pg_policies where schemaname='public' and tablename='bmr_documents' and policyname='bmr_documents_insert_own';") 'guarded'

  # -- 2. rollbacks -----------------------------------------------------------
  Apply-File (Join-Path $rollbackDir '00081_rollback.sql')
  Apply-File (Join-Path $rollbackDir '00080_rollback.sql')

  Add-Result '00080 trigger dropped' (Q "select count(*) from pg_trigger where tgname='trg_land_registrations_deed_guard' and not tgisinternal;") '0'
  Add-Result '00080 function dropped' (Q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='land_registrations_deed_guard';") '0'
  Add-Result '00081 customer policy restored' (Q "select case when coalesce(with_check,'') ilike '%deleted_at%' then 'guarded' else 'unguarded' end from pg_policies where schemaname='public' and tablename='customer_documents' and policyname='customer_documents_insert_own';") 'unguarded'
  Add-Result '00081 bmr policy restored' (Q "select case when coalesce(with_check,'') ilike '%CANCELLED%' then 'guarded' else 'unguarded' end from pg_policies where schemaname='public' and tablename='bmr_documents' and policyname='bmr_documents_insert_own';") 'unguarded'

  # -- 3. re-apply ------------------------------------------------------------
  Apply-File (Join-Path $migDir '00080_land_registration_deed_authorization_guard.sql')
  Apply-File (Join-Path $migDir '00081_document_parent_lifecycle_guard.sql')

  Add-Result '00080 trigger restored' (Q "select count(*) from pg_trigger where tgname='trg_land_registrations_deed_guard' and not tgisinternal;") '1'
  Add-Result '00080 function restored' (Q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='land_registrations_deed_guard';") '1'
  Add-Result '00081 customer policy re-guarded' (Q "select case when coalesce(with_check,'') ilike '%deleted_at%' then 'guarded' else 'unguarded' end from pg_policies where schemaname='public' and tablename='customer_documents' and policyname='customer_documents_insert_own';") 'guarded'
  Add-Result '00081 bmr policy re-guarded' (Q "select case when coalesce(with_check,'') ilike '%CANCELLED%' then 'guarded' else 'unguarded' end from pg_policies where schemaname='public' and tablename='bmr_documents' and policyname='bmr_documents_insert_own';") 'guarded'
}
finally {
  $script:rows | Export-Csv -NoTypeInformation -Path $csvPath
  docker rm -f $container 2>$null | Out-Null
}

if ($script:pass) { Write-Host 'PREREQ ROLLBACK CHECK: PASS' } else { Write-Host 'PREREQ ROLLBACK CHECK: FAIL' }
