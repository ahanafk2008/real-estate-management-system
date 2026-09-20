# run-verify.ps1 - Batch 4W activity-scope fix verification (00072).
#
# Replays the migration chain 00001 -> 00071 into a throwaway postgres:15
# container, seeds it, runs the BEFORE-LEAK DEMO against the buggy 00071
# record_activity body (evidence of the leak), then applies 00072 and runs:
#   1. record_activity_scope_test.sql   - the new regression suite (23 checks)
#   2. company_isolation_test.sql       - company-boundary regression
#   3. security_rls_test.sql            - global RLS regression
#
# Usage:
#   ./tests/batch4w-activity-fix/run-verify.ps1             # reuse container
#   ./tests/batch4w-activity-fix/run-verify.ps1 -Recreate   # fresh container

param(
  [string]$Container = 'rems-db-4wfix',
  [switch]$Recreate
)

$ErrorActionPreference = 'Stop'
$repo  = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$mig   = Join-Path $repo 'supabase\migrations'
$tests = Join-Path $repo 'supabase\tests'
$fx    = Join-Path $tests 'acts_fixtures.sql'
$suite = Join-Path $tests 'record_activity_scope_test.sql'
$demo  = Join-Path $PSScriptRoot '_before_leak_demo.sql'
$out   = Join-Path $PSScriptRoot '_before_leak_demo.out.txt'
$pass  = $true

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

Write-Host '== Copying harness + migrations 00001 -> 00071 (00072 applied separately) =='
$schemaFiles = @((Get-ChildItem $tests -Filter '00_harness.sql')) +
               @(Get-ChildItem $mig -Filter '*.sql' | Where-Object { $_.Name -notlike '00072*' } | Sort-Object Name)
foreach ($f in $schemaFiles) {
  docker cp $f.FullName "${Container}:/tmp/$($f.Name)" | Out-Null
}

Write-Host "== Applying harness + migrations 00001 -> $($schemaFiles[-1].Name.Substring(0,5)) =="
foreach ($f in $schemaFiles) {
  $outp = docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f "/tmp/$($f.Name)" 2>&1
  if ($LASTEXITCODE -ne 0) {
    Write-Host "MIGRATION FAILED: $($f.Name)"
    $outp | Out-String | Write-Host
    throw "Migration failed: $($f.Name)"
  }
  if ($f.Name -like '00071*') { $outp | Out-String | Write-Host }
  Write-Host "  applied $($f.Name)"
}

# The harness's service_role grants run before the migrations create any
# tables, so they land on nothing. Re-apply them now that the schema is
# complete (real Supabase provides these via default privileges).
docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant all on all functions in schema public to service_role;" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'service_role grants failed' }

Write-Host '== Seeding =='
docker cp (Join-Path $repo 'supabase\seed\seed.sql') "${Container}:/tmp/seed.sql" | Out-Null
docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "set app.environment='development'" -f /tmp/seed.sql | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Seed failed' }

# --- Phase 1: demonstrate the bug against the 00071 body --------------------
Write-Host '== BEFORE-LEAK DEMO (buggy 00071 record_activity) =='
foreach ($f in @($fx, $demo)) { docker cp $f "${Container}:/tmp/$([IO.Path]::GetFileName($f))" | Out-Null }
$demoOut = docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/_before_leak_demo.sql 2>&1
($demoOut | Out-String) | Set-Content -Path $out
$demoOut | Out-String | Write-Host
if (($demoOut -join "`n") -match '(?m)^psql:.*FATAL|ERROR:') {
  Write-Host 'BEFORE-LEAK DEMO: unexpected ERROR (see _before_leak_demo.out.txt)'
  $pass = $false
} else {
  Write-Host 'BEFORE-LEAK DEMO: captured (evidence in _before_leak_demo.out.txt)'
}

# --- Phase 2: apply the fix and run the regression suite --------------------
Write-Host '== Applying 00072_fix_record_activity_scope.sql =='
$fix = Join-Path $mig '00072_fix_record_activity_scope.sql'
docker cp $fix "${Container}:/tmp/00072_fix_record_activity_scope.sql" | Out-Null
$fixOut = docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/00072_fix_record_activity_scope.sql 2>&1
$fixOut | Out-String | Write-Host
if ($LASTEXITCODE -ne 0) { Write-Host '00072 FAILED'; $pass = $false }

Write-Host '== Running record_activity_scope_test.sql (fixed function) =='
docker cp $suite "${Container}:/tmp/record_activity_scope_test.sql" | Out-Null
$suiteOut = docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/record_activity_scope_test.sql 2>&1
$suiteOut | Out-String | Write-Host
if (($suiteOut -join "`n") -match [regex]::Escape('RECORD ACTIVITY SCOPE TESTS PASSED')) {
  Write-Host 'record_activity_scope_test.sql: PASS'
} else {
  Write-Host 'record_activity_scope_test.sql: FAIL'
  $pass = $false
}

# --- Phase 3: regression suites ---------------------------------------------
$suites = @(
  @{ File = 'company_isolation_test.sql'; Marker = 'COMPANY ISOLATION TESTS PASSED' },
  @{ File = 'security_rls_test.sql';      Marker = 'SECURITY RLS TESTS PASSED' }
)
foreach ($s in $suites) {
  $src = Join-Path $tests $s.File
  if (-not (Test-Path $src)) { Write-Host "SKIP (missing): $($s.File)"; continue }
  docker cp $src "${Container}:/tmp/$($s.File)" | Out-Null
  Write-Host "== Running $($s.File) =="
  $so = docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f "/tmp/$($s.File)" 2>&1
  $so | Out-String | Write-Host
  if (($so -join "`n") -match [regex]::Escape($s.Marker)) {
    Write-Host "$($s.File): PASS"
  } else {
    Write-Host "$($s.File): FAIL"
    $pass = $false
  }
}

if (-not $pass) { exit 1 }
Write-Host 'BATCH 4W ACTIVITY-SCOPE FIX VERIFICATION: PASS'
