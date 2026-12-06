# run_audit.ps1 - Batch 4X audit: full replay (00001 -> 00074) + regression.
#
# Replays the Supabase shim harness (supabase/tests/00_harness.sql) followed by
# EVERY migration in name order into a throwaway postgres:15 container with
# ON_ERROR_STOP=1, seeds it, then runs the security regression suites:
#   company_isolation_test.sql            (baseline 60/60)
#   security_rls_test.sql                 (baseline 19/19)
#   company_staff_normal_operations_test.sql (baseline 86/86)
#   record_activity_scope_test.sql        (baseline 23/23; \i's acts_fixtures.sql)
#   batch4x_signup_company_test.sql       (baseline 38/38; Batch 4X, migrations
#                                          00073+00074: signup -> company
#                                          provisioning, bootstrap, forged
#                                          membership/role, directory scope)
# the Batch 4W/4X supplementary probes (also rollback-only):
#   _supplementary_probes.sql             (overload contract, append-only,
#                                          actor protection, survives-destructive)
# and a read-only ledger check against the LIVE dev database (00066-00074).
#
# Usage:
#   ./tests/batch4x/run_audit.ps1             # reuse container, re-apply from scratch
#   ./tests/batch4x/run_audit.ps1 -Recreate   # destroy + recreate the container first

param(
  [string]$Container = 'rems-db-4x',
  [switch]$Recreate
)

$ErrorActionPreference = 'Stop'
$repo  = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$supabase = Join-Path $repo 'supabase'
$mig   = Join-Path $supabase 'migrations'
$tests = Join-Path $supabase 'tests'
$pass  = $true

# ---------------------------------------------------------------------------
# Native-command helper.
#
# psql legitimately writes NOTICE lines to stderr (drop cascades, backfill
# reports, migration post-condition notices such as 00020's owner_id backfill
# and 00073's handle_new_user report). Under Windows PowerShell 5.1,
# $ErrorActionPreference='Stop' turns ANY stderr line from a native command
# into a terminating NativeCommandError even when the process exits 0, which
# aborted the replay for purely cosmetic reasons. Every native invocation whose
# output must be inspected therefore goes through this helper: the preference
# is relaxed for the duration of the call only and the EXIT CODE — not the
# presence of notices — decides success.
# ---------------------------------------------------------------------------
function Invoke-Native {
  param(
    [Parameter(Mandatory)][scriptblock]$Command,
    [string]$FailMessage = 'native command failed'
  )
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $output = & $Command 2>&1 } finally { $ErrorActionPreference = $previous }
  $code = $LASTEXITCODE
  if ($code -ne 0) { throw "$FailMessage (exit $code)`n$($output | Out-String)" }
  return $output
}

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
$null = Invoke-Native -FailMessage 'schema reset failed' -Command {
  docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c 'drop schema if exists public cascade; create schema public; drop schema if exists auth cascade; drop schema if exists storage cascade;'
}

# ---------------------------------------------------------------------------
# MIGRATION LEDGER (file side): every version 1..74 present exactly once,
# applied in ascending name order.
# ---------------------------------------------------------------------------
Write-Host '== Migration ledger (file side) =='
$migFiles = @(Get-ChildItem $mig -Filter '*.sql' | Sort-Object Name)
$versions = @($migFiles | ForEach-Object { $_.Name.Substring(0, 5) })
$dups     = @($versions | Group-Object | Where-Object Count -gt 1)
$nums     = @($versions | ForEach-Object { [int]$_ })
$missing  = @(1..($migFiles.Count) | Where-Object { $nums -notcontains $_ })
if ($dups.Count -gt 0 -or $missing.Count -gt 0 -or $migFiles.Count -ne 74) {
  Write-Host "LEDGER FAIL: files=$($migFiles.Count) dups=[$($dups.Name -join ',')] missing=[$($missing -join ',')]"
  $pass = $false
} else {
  Write-Host 'LEDGER OK: 74 files, versions 00001..00074 contiguous, no duplicates, no missing.'
  foreach ($v in '00066','00067','00068','00069','00070','00071','00072','00073','00074') {
    $f = $migFiles | Where-Object Name -like "$v*" | Select-Object -First 1
    Write-Host "  $v $($f.Name)"
  }
}

Write-Host '== Copying harness + all migrations =='
$schemaFiles = @((Get-ChildItem $tests -Filter '00_harness.sql')) + $migFiles
foreach ($f in $schemaFiles) {
  docker cp $f.FullName "${Container}:/tmp/$($f.Name)" | Out-Null
}

Write-Host "== Applying harness + migrations 00001 -> $($schemaFiles[-1].Name.Substring(0,5)) =="
foreach ($f in $schemaFiles) {
  try {
    $out = Invoke-Native -FailMessage "Migration failed: $($f.Name)" -Command {
      docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f "/tmp/$($f.Name)"
    }
  } catch {
    Write-Host "MIGRATION FAILED: $($f.Name)"
    Write-Host $_.Exception.Message
    throw "Migration failed: $($f.Name)"
  }
  if ($f.Name -like '00073*' -or $f.Name -like '00074*') { $out | Out-String | Write-Host }
  Write-Host "  applied $($f.Name)"
}

# The harness's service_role grants run before the migrations create any
# tables, so they land on nothing. Re-apply them now that the schema is
# complete (real Supabase provides these via default privileges).
$null = Invoke-Native -FailMessage 'service_role grants failed' -Command {
  docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant all on all functions in schema public to service_role;"
}
Write-Host 'All migrations applied cleanly.'

Write-Host '== Seeding =='
docker cp (Join-Path $supabase 'seed\seed.sql') "${Container}:/tmp/seed.sql" | Out-Null
$null = Invoke-Native -FailMessage 'Seed failed' -Command {
  docker exec $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "set app.environment='development'" -f /tmp/seed.sql
}


$suites = @(
  @{ File = 'security_rls_test.sql';                    Marker = 'SECURITY RLS TESTS PASSED';          Baseline = 19 },
  @{ File = 'company_staff_normal_operations_test.sql'; Marker = 'COMPANY STAFF NORMAL OPERATION TESTS PASSED'; Baseline = 86 },
  @{ File = 'company_isolation_test.sql';               Marker = 'COMPANY ISOLATION TESTS PASSED';      Baseline = 60 },
  @{ File = 'record_activity_scope_test.sql';           Marker = 'RECORD ACTIVITY SCOPE TESTS PASSED';  Baseline = 23 },
  # Batch 4X implementation suite (migration 00073): signup -> company
  # provisioning, bootstrap, forged membership/role rejection.
  @{ File = 'batch4x_signup_company_test.sql';          Marker = 'BATCH 4X SIGNUP COMPANY TESTS PASSED'; Baseline = 36 }
)

foreach ($s in $suites) {
  $src = Join-Path $tests $s.File
  if (-not (Test-Path $src)) { Write-Host "SKIP (missing): $($s.File)"; $pass = $false; continue }
  docker cp $src "${Container}:/tmp/$($s.File)" | Out-Null
  # record_activity_scope_test.sql \i's acts_fixtures.sql — copy it too.
  if ($s.File -eq 'record_activity_scope_test.sql') {
    docker cp (Join-Path $tests 'acts_fixtures.sql') "${Container}:/tmp/acts_fixtures.sql" | Out-Null
  }
  Write-Host "== Running $($s.File) (baseline $($s.Baseline)) =="
  $out = Invoke-Native -FailMessage "suite $($s.File) aborted" -Command {
    docker exec -w /tmp $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f "/tmp/$($s.File)"
  }
  $out | Out-String | Write-Host
  if (($out -join "`n") -match [regex]::Escape($s.Marker)) {
    Write-Host "$($s.File): PASS"
  } else {
    Write-Host "$($s.File): FAIL"
    $pass = $false
  }
}

# ---------------------------------------------------------------------------
# Batch 4X supplementary probes (rollback-only; proves the remaining audit
# points: ADMIN destructive authority, activity append-only + actor identity,
# activity survives destructive actions, and the exact RPC contract).
# ---------------------------------------------------------------------------
$probe = Join-Path $PSScriptRoot '_supplementary_probes.sql'
if (Test-Path $probe) {
  docker cp $probe "${Container}:/tmp/_supplementary_probes.sql" | Out-Null
  Write-Host '== Running Batch 4X supplementary probes =='
  $out = Invoke-Native -FailMessage 'supplementary probes aborted' -Command {
    docker exec -w /tmp $Container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/_supplementary_probes.sql
  }
  $out | Out-String | Write-Host
  if (($out -join "`n") -match [regex]::Escape('BATCH 4X SUPPLEMENTARY PROBES PASSED')) {
    Write-Host '_supplementary_probes.sql: PASS'
  } else {
    Write-Host '_supplementary_probes.sql: FAIL'
    $pass = $false
  }
}

# ---------------------------------------------------------------------------
# LIVE DEV DB migration ledger (read-only SELECT against the running Supabase
# container): 00066-00074 must be registered, no duplicate versions.
# ---------------------------------------------------------------------------
Write-Host '== Migration ledger (live dev DB, supabase_migrations.schema_migrations) =='
$live = Invoke-Native -FailMessage 'live ledger query failed' -Command {
  docker exec supabase_db_real-estate-management-system psql -U supabase_admin -d postgres -tA -c "select 'TOTAL=' || count(*) from supabase_migrations.schema_migrations; select 'REG=' || version || ' ' || name from supabase_migrations.schema_migrations where version in ('00066','00067','00068','00069','00070','00071','00072','00073','00074') order by version; select 'DUP=' || version || ' x' || count(*) from supabase_migrations.schema_migrations group by version having count(*) > 1;"
}
$live | ForEach-Object { Write-Host "  $_" }
$regCount   = @($live | Where-Object { $_ -like 'REG=*' }).Count
$dupCount   = @($live | Where-Object { $_ -like 'DUP=*' }).Count
$hasTotal74 = @($live | Where-Object { $_ -eq 'TOTAL=74' }).Count -eq 1
if (-not $hasTotal74 -or $regCount -ne 9 -or $dupCount -gt 0) {
  Write-Host 'LIVE LEDGER: FAIL'
  $pass = $false
} else {
  Write-Host 'LIVE LEDGER: OK (74 rows, 00066-00074 registered, no duplicate versions)'
}

if (-not $pass) { Write-Host 'BATCH 4X INTEGRITY AUDIT: FAIL'; exit 1 }
Write-Host 'BATCH 4X INTEGRITY AUDIT: PASS'
