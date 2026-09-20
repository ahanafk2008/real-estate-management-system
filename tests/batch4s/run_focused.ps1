# run_focused.ps1 - fast Batch 4S loop: apply harness + migrations + seed into a
# throwaway postgres container and run ONLY the company isolation suite.
# Used while iterating; the full supabase/tests/run_tests.ps1 remains the gate.

$ErrorActionPreference = 'Stop'
$supabase = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'supabase'
$mig = Join-Path $supabase 'migrations'
$container = 'rems-db-4s'
$pass = $true

Write-Host '== Ensuring throwaway container =='
$running = docker ps --format '{{.Names}}' | Where-Object { $_ -eq $container }
if (-not $running) {
  docker rm -f $container *> $null 2>&1
  docker run -d --name $container -e POSTGRES_PASSWORD=postgres postgres:15 *> $null
  for ($i = 0; $i -lt 60; $i++) {
    docker exec $container pg_isready -U postgres *> $null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 1
  }
}

Write-Host '== Resetting schema =='
docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c 'drop schema if exists public cascade; create schema public; drop schema if exists auth cascade; drop schema if exists storage cascade;' | Out-Null

Write-Host '== Copying schema + tests =='
$schemaFiles = @((Get-ChildItem (Join-Path $supabase 'tests') -Filter '00_harness.sql')) +
               @(Get-ChildItem $mig -Filter '*.sql' | Sort-Object Name)
foreach ($f in $schemaFiles) {
  docker cp $f.FullName "${container}:/tmp/$($f.Name)" | Out-Null
}
docker cp (Join-Path $supabase 'seed\seed.sql') "${container}:/tmp/seed.sql" | Out-Null
docker cp (Join-Path $supabase 'tests\company_isolation_test.sql') "${container}:/tmp/company_isolation_test.sql" | Out-Null

Write-Host '== Applying schema (harness + all migrations) =='
foreach ($f in $schemaFiles) {
  docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f "/tmp/$($f.Name)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Migration failed: $($f.Name)" }
}
docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant all on all functions in schema public to service_role;" | Out-Null

Write-Host '== Seeding =='
docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "set app.environment='development'" -f /tmp/seed.sql | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Seed failed' }

Write-Host '== Running company isolation tests =='
$out = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/company_isolation_test.sql 2>&1
$out | Out-String | Write-Host
if (($out -join "`n") -match 'ALL .* COMPANY ISOLATION TESTS PASSED') {
  Write-Host 'COMPANY ISOLATION TESTS: PASS'
} else {
  Write-Host 'COMPANY ISOLATION TESTS: FAIL'
  $pass = $false
}

if (-not $pass) { exit 1 }
