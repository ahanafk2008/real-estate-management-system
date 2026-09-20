# replay_migrations.ps1 - Batch 4U fresh-container migration replay (00001 -> 00071).
#
# Applies the Supabase shim harness (supabase/tests/00_harness.sql) followed by
# EVERY migration in name order into a throwaway postgres:15 container with
# ON_ERROR_STOP=1, then seeds and runs the focused Batch 4U suites (the new
# activity suite plus the two suites whose audit expectations this batch
# re-specifies, plus the 4T normal-operations suite as a regression).
#
# Usage:
#   ./tests/batch4u/replay_migrations.ps1             # reuse the container, re-apply from scratch
#   ./tests/batch4u/replay_migrations.ps1 -Recreate   # destroy + recreate the container first
#   ./tests/batch4u/replay_migrations.ps1 -SchemaOnly # migrations only, no seed/suites

param(
  [string]$Container = 'rems-db-4u',
  [switch]$Recreate,
  [switch]$SchemaOnly
)

$ErrorActionPreference = 'Stop'
$supabase = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'supabase'
$mig = Join-Path $supabase 'migrations'
$tests = Join-Path $supabase 'tests'
$pass = $true

Write-Host '== Ensuring throwaway container =='
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker daemon is not running. Start Docker Desktop first.' }
$running = docker ps --format '{{.Names}}' | Where-Object { $_ -eq $Container }
if ($Recreate -or -not $running) {
  docker rm -f $Container *> $null 2>&1
  docker run -d --name $Container -e POSTGRES_PASSWORD=postgres postgres:15 *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Failed to start postgres:15 container' }
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    docker exec $Container pg_isready -U postgres *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw 'postgres:15 did not become ready in time' }
}

Write-Host '== Resetting schema =='
docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c 'drop schema if exists public cascade; create schema public; drop schema if exists auth cascade; drop schema if exists storage cascade;' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'schema reset failed' }

Write-Host '== Copying harness + all migrations =='
$schemaFiles = @((Get-ChildItem $tests -Filter '00_harness.sql')) +
               @(Get-ChildItem $mig -Filter '*.sql' | Sort-Object Name)
foreach ($f in $schemaFiles) {
  docker cp $f.FullName "${Container}:/tmp/$($f.Name)" | Out-Null
}

Write-Host "== Applying harness + migrations 00001 -> $($schemaFiles[-1].Name.Substring(0,5)) =="
foreach ($f in $schemaFiles) {
  $out = docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f "/tmp/$($f.Name)" 2>&1
  if ($LASTEXITCODE -ne 0) {
    Write-Host "MIGRATION FAILED: $($f.Name)"
    $out | Out-String | Write-Host
    throw "Migration failed: $($f.Name)"
  }
  if ($f.Name -like '00071*') { $out | Out-String | Write-Host }
  Write-Host "  applied $($f.Name)"
}

# The harness's service_role grants run before the migrations create any
# tables, so they land on nothing. Re-apply them now that the schema is
# complete (real Supabase provides these via default privileges).
docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant all on all functions in schema public to service_role;" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'service_role grants failed' }
Write-Host 'All migrations applied cleanly.'

if ($SchemaOnly) { Write-Host 'SCHEMA-ONLY REPLAY: PASS'; exit 0 }

Write-Host '== Seeding =='
docker cp (Join-Path $supabase 'seed\seed.sql') "${Container}:/tmp/seed.sql" | Out-Null
docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "set app.environment='development'" -f /tmp/seed.sql | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Seed failed' }

$suites = @(
  @{ File = 'company_activity_test.sql';                Marker = 'COMPANY ACTIVITY TESTS PASSED' },
  @{ File = 'company_isolation_test.sql';               Marker = 'COMPANY ISOLATION TESTS PASSED' },
  @{ File = 'security_rls_test.sql';                    Marker = 'SECURITY RLS TESTS PASSED' },
  @{ File = 'company_staff_normal_operations_test.sql'; Marker = 'COMPANY STAFF NORMAL OPERATION TESTS PASSED' }
)

foreach ($s in $suites) {
  $src = Join-Path $tests $s.File
  if (-not (Test-Path $src)) { Write-Host "SKIP (missing): $($s.File)"; continue }
  docker cp $src "${Container}:/tmp/$($s.File)" | Out-Null
  Write-Host "== Running $($s.File) =="
  $out = docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f "/tmp/$($s.File)" 2>&1
  $out | Out-String | Write-Host
  if (($out -join "`n") -match [regex]::Escape($s.Marker)) {
    Write-Host "$($s.File): PASS"
  } else {
    Write-Host "$($s.File): FAIL"
    $pass = $false
  }
}

if (-not $pass) { exit 1 }
Write-Host 'BATCH 4U REPLAY + FOCUSED SUITES: PASS'