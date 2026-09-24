# =============================================================================
# demo_documents.ps1 — uploads synthetic DEMO document files to the private
# local-supabase storage buckets so EVERY DEMO document metadata row created
# by demo_seed.sql has a matching storage object.
#
# The storage keys are NOT hard-coded. They are read from the LIVE database:
#   * customer_documents.storage_key           -> bucket "customer-documents"
#   * bmr_documents.storage_key                -> bucket "bmr-documents"
#   * land_registrations.document_storage_key  -> bucket "land-registration-documents"
# The canonical owner-scoped keys embed the seeded admin user id AND the
# owning customer/BMR entity ids. BMR ids regenerate every time demo_seed.sql
# is re-run, so reading the exact current key from the live metadata rows is
# the only correct source of truth.
#
# Credentials use the repository's existing local-Supabase mechanism: the
# git-ignored .env.local (SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_URL),
# or those environment variables when already set. No secret is printed or
# committed.
#
# Idempotent: every upload is an upsert (x-upsert), so re-running the script
# simply overwrites the same DEMO objects - it never creates duplicates or
# stale objects and never touches non-DEMO files.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File supabase\seed\demo_documents.ps1
# =============================================================================
$ErrorActionPreference = "Stop"

$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$repoRoot  = Join-Path $scriptDir "..\.."
$envFile   = Join-Path $repoRoot ".env.local"

# ---------------------------------------------------------------------------
# Read one KEY=VALUE pair from a dot-env file (mirrors scripts/*.py load_env).
# ---------------------------------------------------------------------------
function Get-DotEnvValue {
  param([string] $Path, [string] $Name)
  if (-not (Test-Path $Path)) { return $null }
  foreach ($line in Get-Content -Path $Path) {
    $m = [regex]::Match($line, "^\s*$Name\s*=\s*(.*?)\s*$")
    if ($m.Success) {
      $value = $m.Groups[1].Value
      $q = [regex]::Match($value, '^"(.*)"$')
      if ($q.Success) { return $q.Groups[1].Value }
      return $value
    }
  }
  return $null
}

# ---------------------------------------------------------------------------
# 1. Resolve local Supabase endpoint + service key.
# ---------------------------------------------------------------------------
$serviceKey = $null
if ($env:SUPABASE_SERVICE_ROLE_KEY) { $serviceKey = $env:SUPABASE_SERVICE_ROLE_KEY }
else { $serviceKey = Get-DotEnvValue $envFile "SUPABASE_SERVICE_ROLE_KEY" }
if (-not $serviceKey) {
  throw "Supabase service key not found. Set SUPABASE_SERVICE_ROLE_KEY in the environment or in $envFile (see .env.example)."
}

$endpoint = $null
if ($env:NEXT_PUBLIC_SUPABASE_URL) { $endpoint = $env:NEXT_PUBLIC_SUPABASE_URL }
else { $endpoint = Get-DotEnvValue $envFile "NEXT_PUBLIC_SUPABASE_URL" }
if (-not $endpoint) { $endpoint = "http://127.0.0.1:54321" }
$endpoint = [string]$endpoint
if ($endpoint.EndsWith("/")) { $endpoint = $endpoint.Substring(0, $endpoint.Length - 1) }

$headers = @{ apikey = $serviceKey; Authorization = "Bearer $serviceKey" }

# ---------------------------------------------------------------------------
# 2. Query the live metadata rows (DEMO keys only). Nothing is hard-coded.
#    (No @(...) wrapper: PS 5.1 Invoke-RestMethod already yields a proper
#    array for JSON arrays, and the wrapper would nest it once.)
# ---------------------------------------------------------------------------
$custRows = Invoke-RestMethod -Uri "$endpoint/rest/v1/customer_documents?select=storage_key&storage_key=like.*DEMO*&is_current=is.true" -Headers $headers -Method Get
$bmrRows  = Invoke-RestMethod -Uri "$endpoint/rest/v1/bmr_documents?select=storage_key&storage_key=like.*DEMO*&is_current=is.true" -Headers $headers -Method Get
$lrRows   = Invoke-RestMethod -Uri "$endpoint/rest/v1/land_registrations?select=document_storage_key&document_storage_key=like.*DEMO*" -Headers $headers -Method Get

$docs  = @()
$nCust = 0
$nBmr  = 0
$nLr   = 0

foreach ($r in $custRows) {
  if ($r.storage_key -like "*/DEMO-*") {
    $docs += , @{ bucket = "customer-documents"; key = $r.storage_key }
    $nCust++
  }
}
foreach ($r in $bmrRows) {
  if ($r.storage_key -like "*/DEMO-*") {
    $docs += , @{ bucket = "bmr-documents"; key = $r.storage_key }
    $nBmr++
  }
}
foreach ($r in $lrRows) {
  if ($r.document_storage_key -and ($r.document_storage_key -like "*/DEMO-*")) {
    $docs += , @{ bucket = "land-registration-documents"; key = $r.document_storage_key }
    $nLr++
  }
}

if ($docs.Count -eq 0) {
  throw "No DEMO document metadata rows found. Run supabase/seed/demo_seed.sql first."
}

# ---------------------------------------------------------------------------
# 3. Synthetic single-page PDF, padded to exactly 2148 bytes (matches the
#    file_size_bytes recorded in the DEMO metadata rows).
# ---------------------------------------------------------------------------
$pdfHeader = "%PDF-1.4`n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj`n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj`n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R>>endobj`n4 0 obj<</Length 62>>stream`nBT /F1 10 Tf 10 60 Td (REMS DEMO SYNTHETIC DOCUMENT - NOT A REAL ID) Tj ET`nendstream endobj`ntrailer<</Root 1 0 R>>`n%%EOF"
$body = [System.Text.Encoding]::ASCII.GetBytes($pdfHeader)
if ($body.Length -gt 2148) { throw "Synthetic PDF header larger than target size (2148 bytes)" }
$content = New-Object -TypeName 'byte[]' -ArgumentList 2148
[Array]::Copy($body, $content, $body.Length)
$tmp = Join-Path $env:TEMP "rems-demo-doc.pdf"
[System.IO.File]::WriteAllBytes($tmp, $content)

# ---------------------------------------------------------------------------
# 4. Upsert every DEMO object and print a per-key result line.
# ---------------------------------------------------------------------------
Write-Host ""
Write-Host "== DEMO document upload =="
Write-Host "endpoint      : $endpoint"
Write-Host "metadata rows : customer=$nCust  bmr=$nBmr  land_registration=$nLr  (total=$($docs.Count))"
Write-Host ""

$i         = 0
$okCount   = 0
$failCount = 0
$summary   = @()

foreach ($doc in $docs) {
  $i++
  $uri = "$endpoint/storage/v1/object/$($doc.bucket)/$($doc.key)"
  $code = "ERR"
  try {
    $code = (curl.exe -s -o NUL -w "%{http_code}" -X POST $uri `
      -H "apikey: $serviceKey" `
      -H "Authorization: Bearer $serviceKey" `
      -H "Content-Type: application/pdf" -H "x-upsert: true" `
      --data-binary "@$tmp").Trim()
  } catch {
    $code = "ERR"
  }
  if ($code -eq "200" -or $code -eq "201") {
    $okCount++
    $status = "OK (upsert)"
  } else {
    $failCount++
    $status = "FAILED"
  }
  $line = "  [$i/$($docs.Count)] HTTP $code  $($doc.bucket)  $($doc.key)  $status"
  $summary += , $line
  Write-Host $line
}

Write-Host ""
Write-Host "== Summary =="
Write-Host "RESULT: $okCount uploaded, $failCount failed"
Remove-Item -Force $tmp

if ($failCount -gt 0) {
  throw "$failCount DEMO document upload(s) failed."
}
Write-Host "OK: all DEMO document metadata rows now have a matching storage object."