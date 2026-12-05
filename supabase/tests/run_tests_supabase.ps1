<#
.SYNOPSIS
    Runs all 32 database test suites against a disposable Supabase local stack.
    Uses the Supabase CLI to start the stack, reset the database from migrations,
    apply the development seed, and execute all test suites.

.REQUIREMENTS
    - Docker Desktop running
    - Supabase CLI (pinned via npx)
    - Node.js (for npx)

.USAGE
    powershell -ExecutionPolicy Bypass -File supabase\tests\run_tests_supabase.ps1

.OUTPUTS
    - Individual suite results
    - Total pass/fail counts
    - Exits 0 if all pass, 1 if any fail
#>

$ErrorActionPreference = 'Continue'

# Configuration
$supabaseDir = Join-Path $PSScriptRoot '..'
$testsDir    = $PSScriptRoot
$cli         = 'npx'
$cliArgs     = 'supabase'
$projectId   = 'real-estate-management-system'

# Set environment for seed
$env:APP_ENVIRONMENT = 'development'

Write-Host '== Checking Docker daemon =='
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker daemon is not running. Start Docker Desktop first.' }

Write-Host '== Starting Supabase local stack =='
# Load local env (for Google OAuth secret interpolation in config.toml)
$envFile = Join-Path $supabaseDir '.env'
$loaded = 0
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
        if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
            Set-Item -Path "env:$($Matches[1])" -Value $Matches[2]
            $loaded++
        }
    }
}
Write-Host "[supabase-dev] loaded $loaded env var(s) from supabase/.env"

# Start the stack (idempotent: stops any existing first)
& $cli $cliArgs stop --no-backup 2>$null | Out-Null
$startOutput = & $cli $cliArgs start 2>&1
$startOutput | Out-String | Write-Host
# supabase start runs db reset internally which may fail on seed (app.environment not set)
# This is expected - migrations are applied, but containers are stopped after seed failure.
# We'll start the stack again (which will skip migrations since they're applied) and then run seed manually.
$startOutputStr = $startOutput | Out-String
if ($LASTEXITCODE -ne 0 -and $startOutputStr -notmatch 'seed blocked: app\.environment is not') {
    throw 'Failed to start Supabase local stack (initial migration run)'
}

# Start the stack again - this time it should skip migrations and just start containers
Write-Host '== Starting Supabase stack (containers only) =='
$startOutput2 = & $cli $cliArgs start 2>&1
$startOutput2 | Out-String | Write-Host
if ($LASTEXITCODE -ne 0) { throw 'Failed to start Supabase local stack (container start)' }

Write-Host '== Waiting for database to be ready =='
$containerName = "supabase_db_${projectId}"
$ready = $false
for ($i = 0; $i -lt 120; $i++) {
    docker exec $containerName pg_isready -U postgres *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
}
if (-not $ready) { throw 'Supabase database did not become ready in time' }

# Apply seed manually with the required GUC
Write-Host '== Applying development seed =='
$seedPath = Join-Path $supabaseDir 'seed\seed.sql'
docker cp $seedPath "${containerName}:/tmp/seed.sql"
docker exec $containerName psql -U postgres -d postgres -c "set app.environment='development';" -f /tmp/seed.sql | Out-String | Write-Host
if ($LASTEXITCODE -ne 0) { throw 'Seed failed' }
Write-Host 'Seed applied successfully.'

Write-Host '== Verifying all 94 migrations applied =='
$migList = & $cli $cliArgs migration list --local 2>&1
$migList | Out-String | Write-Host
# Parse JSON output to count migrations
$migJson = $migList | ConvertFrom-Json
$appliedCount = $migJson.migrations.Count
Write-Host "Migrations applied: $appliedCount"
if ($appliedCount -ne 94) { throw "Expected 94 migrations, found $appliedCount" }

# Discover all test suites (*_test.sql excluding harness)
$testFiles = Get-ChildItem $testsDir -Filter '*_test.sql' | Where-Object { $_.Name -ne '00_harness.sql' } | Sort-Object Name
$suiteCount = $testFiles.Count
Write-Host "== Found $suiteCount database test suites =="
$testFiles | ForEach-Object { Write-Host "  - $($_.Name)" }

$pass = $true
$results = @()

foreach ($testFile in $testFiles) {
    $suiteName = $testFile.BaseName
    Write-Host "== Running $suiteName =="
    
    $containerName = "supabase_db_${projectId}"
    # Copy test file to container
    $containerPath = "/tmp/$($testFile.Name)"
    docker cp $testFile.FullName "${containerName}:${containerPath}" | Out-Null
    
    # Run the test
    $output = docker exec $containerName psql -U postgres -d postgres -f $containerPath 2>&1
    $output | Out-String | Write-Host
    
    # Check for pass/fail pattern
    $passed = $false
    if ($output -match "ALL \d+ .* TESTS PASSED") {
        $passed = $true
        Write-Host "${suiteName}: PASS"
    } elseif ($output -match "ALL .* TESTS PASSED") {
        $passed = $true
        Write-Host "${suiteName}: PASS"
    } else {
        Write-Host "${suiteName}: FAIL"
        $pass = $false
    }
    
    $results += [pscustomobject]@{
        Suite = $suiteName
        Passed = $passed
    }
}

Write-Host ''
Write-Host '== TEST SUMMARY =='
$passedCount = ($results | Where-Object { $_.Passed }).Count
$failedCount = ($results | Where-Object { -not $_.Passed }).Count

$results | Format-Table Suite, @{Name='Result'; Expression={ if ($_.Passed) { 'PASS' } else { 'FAIL' } }} -AutoSize | Out-String | Write-Host

Write-Host ''
Write-Host "Total suites: $suiteCount"
Write-Host "Passed:       $passedCount"
Write-Host "Failed:       $failedCount"

if ($pass) {
    Write-Host ''
    Write-Host 'ALL DATABASE TESTS PASSED.'
    exit 0
} else {
    Write-Host ''
    Write-Host 'DATABASE TESTS FAILED.'
    exit 1
}