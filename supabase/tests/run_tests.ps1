# run_tests.ps1 - applies the schema + seed into a throwaway postgres:15
# container and runs the integrity + concurrency suites.
#
# Requires: Docker Desktop running.
#
# Usage:   ./supabase/tests/run_tests.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot          # ...\supabase
$mig  = Join-Path $root 'migrations'
$container = 'rems-db-test'
$pass = $true

Write-Host '== Checking Docker daemon =='
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker daemon is not running. Start Docker Desktop first.' }

Write-Host '== Starting throwaway postgres:15 container =='
docker rm -f $container *> $null 2>&1
docker run -d --name $container -e POSTGRES_PASSWORD=postgres postgres:15 *> $null
if ($LASTEXITCODE -ne 0) { throw 'Failed to start postgres:15 container' }

$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  docker exec $container pg_isready -U postgres *> $null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 1
}
if (-not $ready) { throw 'postgres:15 did not become ready in time' }

Write-Host '== Copying schema + tests into container =='
$schemaFiles = @((Get-ChildItem (Join-Path $root 'tests') -Filter '00_harness.sql')) +
               @(Get-ChildItem $mig -Filter '*.sql' | Sort-Object Name)
foreach ($f in $schemaFiles) {
  docker cp $f.FullName "${container}:/tmp/$($f.Name)" | Out-Null
}
docker cp (Join-Path $root 'seed\seed.sql')            "${container}:/tmp/seed.sql"            | Out-Null
docker cp (Join-Path $root 'tests\integrity_test.sql') "${container}:/tmp/integrity_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\payment_test.sql') "${container}:/tmp/payment_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\payment_edit_test.sql') "${container}:/tmp/payment_edit_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\payment_cancel_test.sql') "${container}:/tmp/payment_cancel_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\payment_bounce_test.sql') "${container}:/tmp/payment_bounce_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\security_rls_test.sql') "${container}:/tmp/security_rls_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\concurrency_test.sql') "${container}:/tmp/concurrency_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\concurrency_edit_test.sql') "${container}:/tmp/concurrency_edit_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\refund_test.sql') "${container}:/tmp/refund_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\reg_charge_refund_test.sql') "${container}:/tmp/reg_charge_refund_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\concurrency_refund_test.sql') "${container}:/tmp/concurrency_refund_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\settlement_test.sql') "${container}:/tmp/settlement_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\concurrency_settlement_test.sql') "${container}:/tmp/concurrency_settlement_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\bmr_test.sql') "${container}:/tmp/bmr_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\concurrency_bmr_test.sql') "${container}:/tmp/concurrency_bmr_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\bmr_cancel_test.sql') "${container}:/tmp/bmr_cancel_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\concurrency_bmr_cancel_test.sql') "${container}:/tmp/concurrency_bmr_cancel_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\land_registration_test.sql') "${container}:/tmp/land_registration_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\notification_test.sql') "${container}:/tmp/notification_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\notification_preferences_test.sql') "${container}:/tmp/notification_preferences_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\completed_bmr_guard_test.sql') "${container}:/tmp/completed_bmr_guard_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\profile_self_escalation_test.sql') "${container}:/tmp/profile_self_escalation_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\mfa_enrolled_at_guard_test.sql') "${container}:/tmp/mfa_enrolled_at_guard_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\completed_bmr_financial_freeze_test.sql') "${container}:/tmp/completed_bmr_financial_freeze_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\payments_direct_write_guard_test.sql') "${container}:/tmp/payments_direct_write_guard_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\refund_direct_write_guard_test.sql') "${container}:/tmp/refund_direct_write_guard_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\financial_children_direct_write_guard_test.sql') "${container}:/tmp/financial_children_direct_write_guard_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\personal_erp_bmr_numbering_test.sql') "${container}:/tmp/personal_erp_bmr_numbering_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\personal_erp_isolation_test.sql') "${container}:/tmp/personal_erp_isolation_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\promote_staff_to_admin_test.sql') "${container}:/tmp/promote_staff_to_admin_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\concurrency_promote_test.sql') "${container}:/tmp/concurrency_promote_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\company_isolation_test.sql') "${container}:/tmp/company_isolation_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\batch4x_signup_company_test.sql') "${container}:/tmp/batch4x_signup_company_test.sql" | Out-Null
docker cp (Join-Path $root 'tests\profiles_privacy_test.sql') "${container}:/tmp/profiles_privacy_test.sql" | Out-Null


Write-Host '== Applying schema (harness + all migrations) + seed =='
foreach ($f in $schemaFiles) {
  docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -f "/tmp/$($f.Name)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Migration failed: $($f.Name)" }
}
# The harness's service_role grants run before the migrations create any
# tables, so they land on nothing. Re-apply them now that the schema is
# complete (real Supabase provides these via default privileges).
docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant all on all functions in schema public to service_role;" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'service_role grants failed' }
docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c "set app.environment='development'" -f /tmp/seed.sql | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Seed failed' }
Write-Host 'Schema + seed applied OK.'

Write-Host '== Running integrity tests =='
$out = docker exec $container psql -U postgres -d postgres -f /tmp/integrity_test.sql 2>&1
$out | Out-String | Write-Host
if (($out -join "`n") -match 'ALL .* INTEGRITY TESTS PASSED') {
  Write-Host 'INTEGRITY TESTS: PASS'
} else {
  Write-Host 'INTEGRITY TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running payment recording tests =='
$pay = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/payment_test.sql 2>&1
$pay | Out-String | Write-Host
if (($pay -join "`n") -match 'ALL .* PAYMENT TESTS PASSED') {
  Write-Host 'PAYMENT TESTS: PASS'
} else {
  Write-Host 'PAYMENT TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running payment editing tests =='
$pedit = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/payment_edit_test.sql 2>&1
$pedit | Out-String | Write-Host
if (($pedit -join "`n") -match 'ALL .* PAYMENT EDIT TESTS PASSED') {
  Write-Host 'PAYMENT EDIT TESTS: PASS'
} else {
  Write-Host 'PAYMENT EDIT TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running payment cancellation tests =='
$pcan = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/payment_cancel_test.sql 2>&1
$pcan | Out-String | Write-Host
if (($pcan -join "`n") -match 'ALL .* PAYMENT CANCEL TESTS PASSED') {
  Write-Host 'PAYMENT CANCEL TESTS: PASS'
} else {
  Write-Host 'PAYMENT CANCEL TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running cheque bounce tests =='
$pboun = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/payment_bounce_test.sql 2>&1
$pboun | Out-String | Write-Host
if (($pboun -join "`n") -match 'ALL .* PAYMENT BOUNCE TESTS PASSED') {
  Write-Host 'PAYMENT BOUNCE TESTS: PASS'
} else {
  Write-Host 'PAYMENT BOUNCE TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running refund tests =='
$refund = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/refund_test.sql 2>&1
$refund | Out-String | Write-Host
if (($refund -join "`n") -match 'ALL .* REFUND TESTS PASSED') {
  Write-Host 'REFUND TESTS: PASS'
} else {
  Write-Host 'REFUND TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running registration charge refund tests =='
$regrefund = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/reg_charge_refund_test.sql 2>&1
$regrefund | Out-String | Write-Host
if (($regrefund -join "`n") -match 'ALL .* REG CHARGE REFUND TESTS PASSED') {
  Write-Host 'REG CHARGE REFUND TESTS: PASS'
} else {
  Write-Host 'REG CHARGE REFUND TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running settlement tests =='
$settle = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/settlement_test.sql 2>&1
$settle | Out-String | Write-Host
if (($settle -join "`n") -match 'ALL .* SETTLEMENT TESTS PASSED') {
  Write-Host 'SETTLEMENT TESTS: PASS'
} else {
  Write-Host 'SETTLEMENT TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running completed-BMR mutation guard tests =='
$guard = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/completed_bmr_guard_test.sql 2>&1
$guard | Out-String | Write-Host
if (($guard -join "`n") -match 'ALL .* COMPLETED BMR GUARD TESTS PASSED') {
  Write-Host 'COMPLETED BMR GUARD TESTS: PASS'
} else {
  Write-Host 'COMPLETED BMR GUARD TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running profile self-escalation tests =='
$prof = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/profile_self_escalation_test.sql 2>&1
$prof | Out-String | Write-Host
if (($prof -join "`n") -match 'ALL .* PROFILE SELF-ESCALATION TESTS PASSED') {
  Write-Host 'PROFILE SELF-ESCALATION TESTS: PASS'
} else {
  Write-Host 'PROFILE SELF-ESCALATION TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running MFA enrolled-at guard tests (00063) =='
$mfae = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/mfa_enrolled_at_guard_test.sql 2>&1
$mfae | Out-String | Write-Host
if (($mfae -join "`n") -match 'ALL .* MFA ENROLLED-AT GUARD TESTS PASSED') {
  Write-Host 'MFA ENROLLED-AT GUARD TESTS: PASS'
} else {
  Write-Host 'MFA ENROLLED-AT GUARD TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running STAFF -> ADMIN promotion tests (00065) =='
$pmt = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/promote_staff_to_admin_test.sql 2>&1
$pmt | Out-String | Write-Host
if (($pmt -join "`n") -match 'ALL .* PROMOTION TESTS PASSED') {
  Write-Host 'PROMOTION TESTS: PASS'
} else {
  Write-Host 'PROMOTION TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running payment direct-write guard tests =='
$pdw = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/payments_direct_write_guard_test.sql 2>&1
$pdw | Out-String | Write-Host
if (($pdw -join "`n") -match 'ALL .* PAYMENT DIRECT-WRITE GUARD TESTS PASSED') {
  Write-Host 'PAYMENT DIRECT-WRITE GUARD TESTS: PASS'
} else {
  Write-Host 'PAYMENT DIRECT-WRITE GUARD TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running completed-BMR financial freeze tests (Phase 3) =='
$p3 = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/completed_bmr_financial_freeze_test.sql 2>&1
$p3 | Out-String | Write-Host
if (($p3 -join "`n") -match 'ALL .* COMPLETED BMR FINANCIAL FREEZE TESTS PASSED') {
  Write-Host 'COMPLETED BMR FINANCIAL FREEZE TESTS: PASS'
} else {
  Write-Host 'COMPLETED BMR FINANCIAL FREEZE TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running refund direct-write guard tests (Phase 4A) =='
$rdw = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/refund_direct_write_guard_test.sql 2>&1
$rdw | Out-String | Write-Host
if (($rdw -join "`n") -match 'ALL .* REFUND DIRECT-WRITE GUARD TESTS PASSED') {
  Write-Host 'REFUND DIRECT-WRITE GUARD TESTS: PASS'
} else {
  Write-Host 'REFUND DIRECT-WRITE GUARD TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running financial children direct-write guard tests (F-C) =='
$fcdw = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/financial_children_direct_write_guard_test.sql 2>&1
$fcdw | Out-String | Write-Host
if (($fcdw -join "`n") -match 'ALL .* FINANCIAL CHILDREN DIRECT-WRITE GUARD TESTS PASSED') {
  Write-Host 'FINANCIAL CHILDREN DIRECT-WRITE GUARD TESTS: PASS'
} else {
  Write-Host 'FINANCIAL CHILDREN DIRECT-WRITE GUARD TESTS: FAIL'
  $pass = $false
}


Write-Host '== Running BMR creation / property linking tests =='
$bmr = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/bmr_test.sql 2>&1
$bmr | Out-String | Write-Host
if (($bmr -join "`n") -match 'ALL .* BMR TESTS PASSED') {
  Write-Host 'BMR TESTS: PASS'
} else {
  Write-Host 'BMR TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running BMR cancellation tests =='
$bcan = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/bmr_cancel_test.sql 2>&1
$bcan | Out-String | Write-Host
if (($bcan -join "`n") -match 'ALL .* BMR CANCEL TESTS PASSED') {
  Write-Host 'BMR CANCEL TESTS: PASS'
} else {
  Write-Host 'BMR CANCEL TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running land registration tests =='
$lr = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/land_registration_test.sql 2>&1
$lr | Out-String | Write-Host
if (($lr -join "`n") -match 'ALL .* LAND REGISTRATION TESTS PASSED') {
  Write-Host 'LAND REGISTRATION TESTS: PASS'
} else {
  Write-Host 'LAND REGISTRATION TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running notification tests =='
$notif = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/notification_test.sql 2>&1
$notif | Out-String | Write-Host
if (($notif -join "`n") -match 'ALL .* NOTIFICATION TESTS PASSED') {
  Write-Host 'NOTIFICATION TESTS: PASS'
} else {
  Write-Host 'NOTIFICATION TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running notification preference tests =='
$notifpref = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/notification_preferences_test.sql 2>&1
$notifpref | Out-String | Write-Host
if (($notifpref -join "`n") -match 'ALL .* NOTIFICATION PREFERENCE TESTS PASSED') {
  Write-Host 'NOTIFICATION PREFERENCE TESTS: PASS'
} else {
  Write-Host 'NOTIFICATION PREFERENCE TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running RLS / role authorization tests =='
$rls = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/security_rls_test.sql 2>&1
$rls | Out-String | Write-Host
if (($rls -join "`n") -match 'ALL .* SECURITY RLS TESTS PASSED') {
  Write-Host 'SECURITY RLS TESTS: PASS'
} else {
  Write-Host 'SECURITY RLS TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running company isolation tests (Batch 4S: 00066-00069) =='
$coiso = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/company_isolation_test.sql 2>&1
$coiso | Out-String | Write-Host
if (($coiso -join "`n") -match 'ALL .* COMPANY ISOLATION TESTS PASSED') {
  Write-Host 'COMPANY ISOLATION TESTS: PASS'
} else {
  Write-Host 'COMPANY ISOLATION TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running Batch 4X signup / company provisioning tests (00073–00075) =='
$b4x = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/batch4x_signup_company_test.sql 2>&1
$b4x | Out-String | Write-Host
if (($b4x -join "`n") -match 'ALL .* BATCH 4X SIGNUP COMPANY TESTS PASSED') {
  Write-Host 'BATCH 4X SIGNUP COMPANY TESTS: PASS'
} else {
  Write-Host 'BATCH 4X SIGNUP COMPANY TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running profiles privacy tests (00052/00053 + 00074 directory scoping) =='
$ppriv = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/profiles_privacy_test.sql 2>&1
$ppriv | Out-String | Write-Host
if (($ppriv -join "`n") -match 'ALL .* PROFILES PRIVACY TESTS PASSED') {
  Write-Host 'PROFILES PRIVACY TESTS: PASS'
} else {
  Write-Host 'PROFILES PRIVACY TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running personal-ERP BMR numbering tests =='
$pnum = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/personal_erp_bmr_numbering_test.sql 2>&1
$pnum | Out-String | Write-Host
if (($pnum -join "`n") -match 'ALL .* NUMBERING TESTS PASSED') {
  Write-Host 'PER-USER BMR NUMBERING TESTS: PASS'
} else {
  Write-Host 'PER-USER BMR NUMBERING TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running personal-ERP RLS isolation tests =='
$piso = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/personal_erp_isolation_test.sql 2>&1
$piso | Out-String | Write-Host
if (($piso -join "`n") -match 'ALL .* ISOLATION TESTS PASSED') {
  Write-Host 'PER-USER RLS ISOLATION TESTS: PASS'
} else {
  Write-Host 'PER-USER RLS ISOLATION TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running profile self-escalation regression tests =='
$psesc = docker exec $container psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/profile_self_escalation_test.sql 2>&1
$psesc | Out-String | Write-Host
if (($psesc -join "`n") -match 'ALL .* PROFILE SELF-ESCALATION TESTS PASSED') {
  Write-Host 'PROFILE SELF-ESCALATION TESTS: PASS'
} else {
  Write-Host 'PROFILE SELF-ESCALATION TESTS: FAIL'
  $pass = $false
}

Write-Host '== Running concurrency test (2 sessions racing on installment 5) =='
docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_test.sql -U postgres postgres
$state = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from payment_allocations pa join installments i on i.id = pa.installment_id where i.installment_no = 5 and pa.status = 'ACTIVE'; select count(*) from payments where notes = 'concurrency test';"
$rows = @($state | Where-Object { $_ -ne '' })
if ($rows.Count -ge 2) {
  Write-Host "Active allocations for installment 5: $($rows[0]) ; concurrency-test payments: $($rows[1])"
  if ($rows[0] -eq '1' -and $rows[1] -eq '1') {
    Write-Host 'CONCURRENCY TEST: PASS'
  } else {
    Write-Host 'CONCURRENCY TEST: FAIL'
    $pass = $false
  }
} else {
  Write-Host 'CONCURRENCY TEST: FAIL (could not read state)'
  $pass = $false
}

Write-Host '== Running edit/allocation concurrency test (edit vs record racing installment 6) =='
docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_edit_test.sql -U postgres postgres
$estate = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from payment_allocations pa join installments i on i.id = pa.installment_id where i.installment_no = 6 and pa.status = 'ACTIVE';"
$erows = @($estate | Where-Object { $_ -ne '' })
if ($erows.Count -ge 1) {
  Write-Host "Active allocations for installment 6: $($erows[0])"
  if ($erows[0] -eq '1') {
    Write-Host 'EDIT/ALLOCATION CONCURRENCY TEST: PASS'
  } else {
    Write-Host 'EDIT/ALLOCATION CONCURRENCY TEST: FAIL'
    $pass = $false
  }
} else {
  Write-Host 'EDIT/ALLOCATION CONCURRENCY TEST: FAIL (could not read state)'
  $pass = $false
}

Write-Host '== Running refund concurrency test (2 sessions racing the same allocation) =='
docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_refund_test.sql -U postgres postgres
$rstate = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from refunds where payment_id = (select id from payments where notes = 'fake cheque') and status = 'ACTIVE'; select count(*) from refund_allocations ra join refunds r on r.id = ra.refund_id where r.payment_id = (select id from payments where notes = 'fake cheque') and ra.status = 'ACTIVE';"
$rrows = @($rstate | Where-Object { $_ -ne '' })
if ($rrows.Count -ge 2) {
  Write-Host "Active refunds: $($rrows[0]) ; active refund-allocation lines: $($rrows[1])"
  if ($rrows[0] -eq '1' -and $rrows[1] -eq '1') {
    Write-Host 'REFUND CONCURRENCY TEST: PASS'
  } else {
    Write-Host 'REFUND CONCURRENCY TEST: FAIL'
    $pass = $false
  }
} else {
  Write-Host 'REFUND CONCURRENCY TEST: FAIL (could not read state)'
  $pass = $false
}

Write-Host '== Running BMR link concurrency test (2 sessions racing to link the same plot) =='
docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_bmr_test.sql -U postgres postgres
$bstate = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from bmr_properties where property_id = '00000000-0000-0000-0000-000000000303' and status = 'ACTIVE'; select status from properties where id = '00000000-0000-0000-0000-000000000303';"
$brows = @($bstate | Where-Object { $_ -ne '' })
if ($brows.Count -ge 2) {
  Write-Host "Active links for plot 104: $($brows[0]) ; plot status: $($brows[1])"
  if ($brows[0] -eq '1' -and $brows[1] -eq 'BOOKED') {
    Write-Host 'BMR LINK CONCURRENCY TEST: PASS'
  } else {
    Write-Host 'BMR LINK CONCURRENCY TEST: FAIL'
    $pass = $false
  }
} else {
  Write-Host 'BMR LINK CONCURRENCY TEST: FAIL (could not read state)'
  $pass = $false
}

Write-Host '== Creating the zero-payment fixture BMR for the BMR cancellation concurrency test (F-A: money-holding BMRs must not cancel) =='
$cfix = docker exec $container psql -tA -U postgres -d postgres -c "select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true); select set_config('request.jwt.claim.role', 'authenticated', true); create temp table fa_fixture_bmr (id uuid); insert into fa_fixture_bmr select public.create_bmr('00000000-0000-0000-0000-000000000200', '00000000-0000-0000-0000-000000000100', 2800.00, '00000000-0000-0000-0000-000000000001'); select bmr_number from bmr_accounts where id in (select id from fa_fixture_bmr);"
$cnrNo = ($cfix | Where-Object { $_ -match '^\s*[0-9]+\s*$' } | Select-Object -Last 1)
if ("$cnrNo" -eq '') {
  Write-Host 'BMR CANCEL CONCURRENCY TEST: FAIL (could not create the fixture BMR)'
  $pass = $false
} else {
  Write-Host "BMR cancellation concurrency fixture number: $cnrNo"
  Write-Host '== Running BMR cancellation concurrency test (2 sessions cancelling the same BMR) =='
  docker exec $container pgbench -n -c 2 -j 2 -t 1 -D bmr_no=$cnrNo -f /tmp/concurrency_bmr_cancel_test.sql -U postgres postgres
  $cstate = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from audit_logs where action = 'CANCEL' and entity_type = 'bmr_accounts' and entity_id = (select id from bmr_accounts where bmr_number = '$cnrNo'); select status from bmr_accounts where bmr_number = '$cnrNo';"
  $crows = @($cstate | Where-Object { $_ -ne '' })
  if ($crows.Count -ge 2) {
    Write-Host "Cancel audits for BMR ${cnrNo}: $($crows[0]) ; BMR status: $($crows[1])"
    if ($crows[0] -eq '1' -and $crows[1] -eq 'CANCELLED') {
      Write-Host 'BMR CANCEL CONCURRENCY TEST: PASS'
    } else {
      Write-Host 'BMR CANCEL CONCURRENCY TEST: FAIL'
      $pass = $false
    }
  } else {
    Write-Host 'BMR CANCEL CONCURRENCY TEST: FAIL (could not read state)'
    $pass = $false
  }
}

Write-Host '== Running settlement concurrency test (2 sessions settling the same BMR) =='
docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_settlement_test.sql -U postgres postgres
$sstate = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from payments where notes = 'settlement concurrency test'; select p.status from properties p join bmr_properties bp on bp.property_id = p.id join bmr_accounts b on b.id = bp.bmr_id where b.bmr_number = '101';"
$srows = @($sstate | Where-Object { $_ -ne '' })
if ($srows.Count -ge 2) {
  Write-Host "Settlement payments: $($srows[0]) ; plot status: $($srows[1])"
  if ($srows[0] -eq '1' -and $srows[1] -eq 'SOLD') {
    Write-Host 'SETTLEMENT CONCURRENCY TEST: PASS'
  } else {
    Write-Host 'SETTLEMENT CONCURRENCY TEST: FAIL'
    $pass = $false
  }
} else {
  Write-Host 'SETTLEMENT CONCURRENCY TEST: FAIL (could not read state)'
  $pass = $false
}

Write-Host '== Creating fixtures for the promotion concurrency test (MFA-enrolled ADMIN + STAFF) =='
$promtarget = '00000000-0000-0000-0000-000000000002'
$promadmin  = '00000000-0000-0000-0000-000000000001'
$promfix = docker exec $container psql -tA -U postgres -d postgres -c "update public.profiles set mfa_enrolled_at = now() where id in ('$promadmin', '$promtarget'); select role from public.profiles where id = '$promtarget';"
if ("$promfix" -notmatch 'STAFF') {
  Write-Host 'PROMOTION CONCURRENCY TEST: FAIL (fixture STAFF not prepared)'
  $pass = $false
} else {
  Write-Host '== Running promotion concurrency test (2 ADMIN sessions promoting the same STAFF) =='
  docker exec $container pgbench -n -c 2 -j 2 -t 1 -f /tmp/concurrency_promote_test.sql -U postgres postgres
  $pstate = docker exec $container psql -tA -U postgres -d postgres -c "select count(*) from audit_logs where action = 'ROLE_PROMOTE' and entity_type = 'profiles' and entity_id = '$promtarget'; select role from public.profiles where id = '$promtarget';"
  $prows = @($pstate | Where-Object { $_ -ne '' })
  if ($prows.Count -ge 2) {
    Write-Host "ROLE_PROMOTE audits for target: $($prows[0]) ; target role: $($prows[1])"
    if ($prows[0] -eq '1' -and $prows[1] -eq 'ADMIN') {
      Write-Host 'PROMOTION CONCURRENCY TEST: PASS'
    } else {
      Write-Host 'PROMOTION CONCURRENCY TEST: FAIL'
      $pass = $false
    }
  } else {
    Write-Host 'PROMOTION CONCURRENCY TEST: FAIL (could not read state)'
    $pass = $false
  }
  # Hygiene: restore the seeded STAFF fixture (the container is discarded, but
  # keep state coherent in case later probes read it). audit_logs stays as-is:
  # it is immutable by design (00010) and the ROLE_PROMOTE row is the expected
  # evidence of the single successful transition.
  docker exec $container psql -q -U postgres -d postgres -c "update public.profiles set role = 'STAFF', mfa_enrolled_at = null where id = '$promtarget';" | Out-Null
}

Write-Host '== Cleaning up =='
docker rm -f $container | Out-Null

if ($pass) { Write-Host 'ALL DATABASE TESTS PASSED.'; exit 0 }
else       { Write-Host 'DATABASE TESTS FAILED.';    exit 1 }
