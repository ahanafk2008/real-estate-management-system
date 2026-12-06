# run_g1_review.ps1 — G1 verification for the 2026-10-28 import batch.
#
# Builds a throwaway postgres:15 database from the COMPLETE migration chain
# (00001-00081 tracked/untracked + final 00082-00086), seeds it, then runs:
#   1. every standalone regression suite in supabase/tests,
#   2. every concurrency suite used by supabase/tests/run_tests.ps1,
#   3. the five final 00082-00086 suites,
#   4. the full rollback chain in a second throwaway database, its structural
#      assertions, and a clean re-apply + final-suite rerun.
#
# This script never touches the local development database. It only creates
# and removes the two throwaway containers named below.
#
# Usage:  ./test-artifacts/import-batch-20261028/migration-review/run_g1_review.ps1

# Native tools (docker/psql) write NOTICEs and benign "no such container"
# messages to stderr. Keep Continue here and check $LASTEXITCODE explicitly so
# a NOTICE can never abort the run.
$ErrorActionPreference = 'Continue'

$here      = $PSScriptRoot
$repo      = (Resolve-Path (Join-Path $here '..\..\..')).Path
$migDir    = Join-Path $repo 'supabase\migrations'
$testDir   = Join-Path $repo 'supabase\tests'
$seed      = Join-Path $repo 'supabase\seed\seed.sql'
$finalDir  = Join-Path $here 'final'
$finalTests = Join-Path $finalDir 'tests'
$rollbackDir = Join-Path $finalDir 'rollback'
$logDir    = Join-Path $here 'g1-logs'
$container = 'rems-db-g1'
$rbContainer = 'rems-db-g1-rb'

$script:results = New-Object System.Collections.Generic.List[object]
$script:pass = $true

if (Test-Path $logDir) { Remove-Item $logDir -Recurse -Force }
New-Item -ItemType Directory -Path $logDir | Out-Null

function Assert-Docker {
  docker info *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Docker daemon is not running. Start Docker Desktop first.' }
}

function Start-ReviewDb([string]$name) {
  docker rm -f $name 2>$null | Out-Null
  docker run -d --name $name -e POSTGRES_PASSWORD=postgres postgres:15 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to start $name" }
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    docker exec $name pg_isready -U postgres *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw "$name did not become ready in time" }
}

function Get-MigrationFiles {
  $files = @()
  $files += @(Get-ChildItem $migDir -Filter '*.sql' | Sort-Object Name)
  $files += @(Get-ChildItem $finalDir -Filter '*.sql' | Where-Object { $_.Name -match '^0008[2-6]_' } | Sort-Object Name)
  # Dedupe by filename: once 00082-00086 are copied into supabase/migrations,
  # the final-dir copies must not be applied a second time.
  return @($files | Group-Object Name | ForEach-Object { $_.Group[0] } | Sort-Object Name)
}

function Apply-FullSchema([string]$name) {
  Write-Host "== [$name] copying harness + migrations =="
  docker cp (Join-Path $testDir '00_harness.sql') "${name}:/tmp/00_harness.sql" | Out-Null
  $migrations = Get-MigrationFiles
  foreach ($f in $migrations) {
    docker cp $f.FullName "${name}:/tmp/$($f.Name)" | Out-Null
  }

  Write-Host "== [$name] applying schema =="
  docker exec $name psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f '/tmp/00_harness.sql' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "[$name] harness failed" }
  foreach ($f in $migrations) {
    docker exec $name psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f "/tmp/$($f.Name)" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "[$name] migration failed: $($f.Name)" }
  }

  docker exec $name psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant all on all functions in schema public to service_role;" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "[$name] service_role grants failed" }

  Write-Host "== [$name] seeding =="
  docker cp $seed "${name}:/tmp/seed.sql" | Out-Null
  docker exec $name psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "set app.environment='development'" -f '/tmp/seed.sql' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "[$name] seed failed" }
}

function Copy-TestFiles([string]$name) {
  foreach ($f in Get-ChildItem $testDir -Filter '*.sql') {
    docker cp $f.FullName "${name}:/tmp/$($f.Name)" | Out-Null
  }
  foreach ($f in Get-ChildItem $finalTests -Filter '*.sql') {
    docker cp $f.FullName "${name}:/tmp/$($f.Name)" | Out-Null
  }
}

function Invoke-SqlSuite([string]$label, [string]$file) {
  Write-Host "== $label =="
  $out = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f "/tmp/$file" 2>&1
  $text = ($out | Out-String)
  [System.IO.File]::WriteAllText((Join-Path $logDir "$label.log"), $text)
  $passed = $text -match 'TESTS PASSED'
  if ($passed) {
    Write-Host "$label : PASS"
  } else {
    Write-Host "$label : FAIL"
    $script:pass = $false
  }
  $script:results.Add([pscustomobject]@{ Phase = 'schema'; Suite = $label; Status = $(if ($passed) { 'PASS' } else { 'FAIL' }) })
}

function Invoke-ConcurrencyCheck([string]$label, [scriptblock]$action) {
  Write-Host "== $label =="
  try {
    $detail = & $action
    $script:results.Add([pscustomobject]@{ Phase = 'concurrency'; Suite = $label; Status = 'PASS'; Detail = $detail })
    Write-Host "${label} : PASS ($detail)"
  } catch {
    $script:results.Add([pscustomobject]@{ Phase = 'concurrency'; Suite = $label; Status = 'FAIL'; Detail = $_.Exception.Message })
    Write-Host "${label} : FAIL ($($_.Exception.Message))"
    $script:pass = $false
  }
}

Assert-Docker

# ---------------------------------------------------------------------------
# Phase A — full schema + every suite
# ---------------------------------------------------------------------------
Start-ReviewDb $container
Apply-FullSchema $container
Copy-TestFiles $container

$standalone = @(
  'integrity_test.sql',
  'payment_test.sql',
  'payment_edit_test.sql',
  'payment_cancel_test.sql',
  'payment_bounce_test.sql',
  'refund_test.sql',
  'reg_charge_refund_test.sql',
  'settlement_test.sql',
  'completed_bmr_guard_test.sql',
  'profile_self_escalation_test.sql',
  'mfa_enrolled_at_guard_test.sql',
  'promote_staff_to_admin_test.sql',
  'payments_direct_write_guard_test.sql',
  'completed_bmr_financial_freeze_test.sql',
  'refund_direct_write_guard_test.sql',
  'financial_children_direct_write_guard_test.sql',
  'bmr_test.sql',
  'bmr_cancel_test.sql',
  'land_registration_test.sql',
  'land_registration_deed_guard_test.sql',
  'notification_test.sql',
  'notification_preferences_test.sql',
  'security_rls_test.sql',
  'company_isolation_test.sql',
  'batch4x_signup_company_test.sql',
  'profiles_privacy_test.sql',
  'personal_erp_bmr_numbering_test.sql',
  'personal_erp_isolation_test.sql',
  'archive_test.sql',
  'removal_test.sql',
  'batch4z_staff_invitations_test.sql',
  'company_staff_normal_operations_test.sql',
  'document_parent_lifecycle_test.sql',
  'document_staff_upload_authorization_test.sql',
  'record_activity_scope_test.sql'
)
foreach ($f in $standalone) { Invoke-SqlSuite $f $f }

$finalSuites = @(
  '00082_bmr_number_text_test.sql',
  '00083_legacy_schedule_test.sql',
  '00084_price_nullable_test.sql',
  '00085_import_staging_test.sql',
  '00086_hash_gate_test.sql'
)
foreach ($f in $finalSuites) { Invoke-SqlSuite $f $f }

# --- concurrency (same order/state checks as supabase/tests/run_tests.ps1) ---
Invoke-ConcurrencyCheck 'concurrency: payment race' {
  docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_test.sql -U postgres postgres | Out-Null
  $state = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from payment_allocations pa join installments i on i.id = pa.installment_id where i.installment_no = 5 and pa.status = 'ACTIVE'; select count(*) from payments where notes = 'concurrency test';"
  $rows = @($state | Where-Object { $_ -ne '' })
  if ($rows.Count -lt 2 -or $rows[0] -ne '1' -or $rows[1] -ne '1') { throw "active=$($rows[0]) payments=$($rows[1])" }
  "installment5=$($rows[0]) payments=$($rows[1])"
}

Invoke-ConcurrencyCheck 'concurrency: edit vs record' {
  docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_edit_test.sql -U postgres postgres | Out-Null
  $state = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from payment_allocations pa join installments i on i.id = pa.installment_id where i.installment_no = 6 and pa.status = 'ACTIVE';"
  $rows = @($state | Where-Object { $_ -ne '' })
  if ($rows.Count -lt 1 -or $rows[0] -ne '1') { throw "active=$($rows[0])" }
  "installment6=$($rows[0])"
}

Invoke-ConcurrencyCheck 'concurrency: refund' {
  docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_refund_test.sql -U postgres postgres | Out-Null
  $state = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from refunds where payment_id = (select id from payments where notes = 'fake cheque') and status = 'ACTIVE'; select count(*) from refund_allocations ra join refunds r on r.id = ra.refund_id where r.payment_id = (select id from payments where notes = 'fake cheque') and ra.status = 'ACTIVE';"
  $rows = @($state | Where-Object { $_ -ne '' })
  if ($rows.Count -lt 2 -or $rows[0] -ne '1' -or $rows[1] -ne '1') { throw "refunds=$($rows[0]) lines=$($rows[1])" }
  "refunds=$($rows[0]) lines=$($rows[1])"
}

Invoke-ConcurrencyCheck 'concurrency: BMR link' {
  docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_bmr_test.sql -U postgres postgres | Out-Null
  $state = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from bmr_properties where property_id = '00000000-0000-0000-0000-000000000303' and status = 'ACTIVE'; select status from properties where id = '00000000-0000-0000-0000-000000000303';"
  $rows = @($state | Where-Object { $_ -ne '' })
  if ($rows.Count -lt 2 -or $rows[0] -ne '1' -or $rows[1] -ne 'BOOKED') { throw "links=$($rows[0]) status=$($rows[1])" }
  "links=$($rows[0]) status=$($rows[1])"
}

Invoke-ConcurrencyCheck 'concurrency: BMR cancel' {
  $cfix = docker exec $container psql -tA -U postgres -d postgres -c "select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true); select set_config('request.jwt.claim.role', 'authenticated', true); create temp table fa_fixture_bmr (id uuid); insert into fa_fixture_bmr select public.create_bmr('00000000-0000-0000-0000-000000000200', '00000000-0000-0000-0000-000000000100', 2800.00, '00000000-0000-0000-0000-000000000001'); select bmr_number from bmr_accounts where id in (select id from fa_fixture_bmr);"
  $cnrNo = ($cfix | Where-Object { $_ -match '^\s*[0-9]+\s*$' } | Select-Object -Last 1)
  if ("$cnrNo" -eq '') { throw 'could not create the fixture BMR' }
  docker exec $container pgbench -n -c 2 -j 2 -t 1 -D bmr_no=$cnrNo -f /tmp/concurrency_bmr_cancel_test.sql -U postgres postgres | Out-Null
  $state = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from audit_logs where action = 'CANCEL' and entity_type = 'bmr_accounts' and entity_id = (select id from bmr_accounts where bmr_number = '$cnrNo'); select status from bmr_accounts where bmr_number = '$cnrNo';"
  $rows = @($state | Where-Object { $_ -ne '' })
  if ($rows.Count -lt 2 -or $rows[0] -ne '1' -or $rows[1] -ne 'CANCELLED') { throw "audits=$($rows[0]) status=$($rows[1])" }
  "fixture=$cnrNo audits=$($rows[0]) status=$($rows[1])"
}

Invoke-ConcurrencyCheck 'concurrency: settlement' {
  docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_settlement_test.sql -U postgres postgres | Out-Null
  $state = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from payments where notes = 'settlement concurrency test'; select p.status from properties p join bmr_properties bp on bp.property_id = p.id join bmr_accounts b on b.id = bp.bmr_id where b.bmr_number = '101';"
  $rows = @($state | Where-Object { $_ -ne '' })
  if ($rows.Count -lt 2 -or $rows[0] -ne '1' -or $rows[1] -ne 'SOLD') { throw "payments=$($rows[0]) status=$($rows[1])" }
  "payments=$($rows[0]) status=$($rows[1])"
}

Invoke-ConcurrencyCheck 'concurrency: STAFF promotion' {
  $target = '00000000-0000-0000-0000-000000000002'
  $admin  = '00000000-0000-0000-0000-000000000001'
  $fix = docker exec $container psql -tA -U postgres -d postgres -c "update public.profiles set mfa_enrolled_at = now() where id in ('$admin', '$target'); select role from public.profiles where id = '$target';"
  if ("$fix" -notmatch 'STAFF') { throw 'fixture STAFF not prepared' }
  docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_promote_test.sql -U postgres postgres | Out-Null
  $state = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from audit_logs where action = 'ROLE_PROMOTE' and entity_type = 'profiles' and entity_id = '$target'; select role from public.profiles where id = '$target';"
  $rows = @($state | Where-Object { $_ -ne '' })
  docker exec $container psql -q -U postgres -d postgres -c "update public.profiles set role = 'STAFF', mfa_enrolled_at = null where id = '$target';" | Out-Null
  if ($rows.Count -lt 2 -or $rows[0] -ne '1' -or $rows[1] -ne 'ADMIN') { throw "audits=$($rows[0]) role=$($rows[1])" }
  "audits=$($rows[0]) role=$($rows[1])"
}

# ---------------------------------------------------------------------------
# Phase B — rollback chain in a fresh database, then re-apply
# ---------------------------------------------------------------------------
Start-ReviewDb $rbContainer
Apply-FullSchema $rbContainer
foreach ($f in Get-ChildItem $rollbackDir -Filter '*.sql' | Sort-Object Name -Descending) {
  docker cp $f.FullName "${rbContainer}:/tmp/$($f.Name)" | Out-Null
}
foreach ($f in Get-ChildItem $finalDir -Filter '*.sql' | Where-Object { $_.Name -match '^0008[2-6]_' } | Sort-Object Name) {
  docker cp $f.FullName "${rbContainer}:/tmp/$($f.Name)" | Out-Null
}

Write-Host '== rollback 00086 -> 00082 =='
foreach ($name in @('00086_rollback.sql','00085_rollback.sql','00084_rollback.sql','00083_rollback.sql','00082_rollback.sql')) {
  docker exec $rbContainer psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f "/tmp/$name" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "rollback failed: $name" }
}

$checks = @(
  @{ Label = '00086 RPCs dropped'; Sql = "select case when to_regprocedure('public.apply_import_batch(text,uuid)') is null then 'ok' else 'present' end;" },
  @{ Label = '00085 staging tables dropped'; Sql = "select case when to_regclass('public.import_records') is null then 'ok' else 'present' end;" },
  @{ Label = '00084 price NOT NULL restored'; Sql = "select is_nullable from information_schema.columns where table_schema='public' and table_name='properties' and column_name='price';" },
  @{ Label = '00083 schedule_source removed'; Sql = "select case when count(*) = 0 then 'ok' else 'present' end from information_schema.columns where table_schema='public' and table_name='bmr_accounts' and column_name='schedule_source';" },
  @{ Label = '00082 bmr_number integer restored'; Sql = "select data_type from information_schema.columns where table_schema='public' and table_name='bmr_accounts' and column_name='bmr_number';" }
)
foreach ($c in $checks) {
  $value = (docker exec $rbContainer psql -tA -U postgres -d postgres -c $c.Sql | Out-String).Trim()
  $expected = switch ($c.Label) {
    '00084 price NOT NULL restored' { 'NO' }
    '00082 bmr_number integer restored' { 'integer' }
    default { 'ok' }
  }
  $status = if ($value -eq $expected) { 'PASS' } else { 'FAIL' }
  if ($status -eq 'FAIL') { $script:pass = $false }
  Write-Host "rollback check [$($c.Label)] : $status (got '$value')"
  $script:results.Add([pscustomobject]@{ Phase = 'rollback'; Suite = $c.Label; Status = $status; Detail = $value })
}

Write-Host '== re-applying 00082 -> 00086 =='
foreach ($name in @('00082_bmr_number_text.sql','00083_legacy_schedule_mode.sql','00084_properties_price_nullable.sql','00085_import_staging.sql','00086_import_apply_gate.sql')) {
  docker exec $rbContainer psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f "/tmp/$name" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "re-apply failed: $name" }
}
foreach ($f in Get-ChildItem $finalTests -Filter '*.sql') {
  docker cp $f.FullName "${rbContainer}:/tmp/$($f.Name)" | Out-Null
}
foreach ($f in $finalSuites) {
  $out = docker exec $rbContainer psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f "/tmp/$f" 2>&1
  $text = ($out | Out-String)
  [System.IO.File]::WriteAllText((Join-Path $logDir "rollback-reapply-$f.log"), $text)
  $passed = $text -match 'TESTS PASSED'
  if (-not $passed) { $script:pass = $false }
  Write-Host "re-apply suite $f : $(if ($passed) { 'PASS' } else { 'FAIL' })"
  $script:results.Add([pscustomobject]@{ Phase = 'rollback-reapply'; Suite = $f; Status = $(if ($passed) { 'PASS' } else { 'FAIL' }) })
}

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
$script:results | Export-Csv -Path (Join-Path $here 'g1-results.csv') -NoTypeInformation
Write-Host ''
Write-Host '==== G1 SUMMARY ===='
$script:results | Format-Table -AutoSize | Out-String -Width 220 | Write-Host

Write-Host '== Cleaning up throwaway containers =='
docker rm -f $container *> $null
docker rm -f $rbContainer *> $null

if ($script:pass) { Write-Host 'G1 REVIEW: PASS'; exit 0 }
else { Write-Host 'G1 REVIEW: FAIL'; exit 1 }
