# verify_postgrest.ps1 - Batch 4S live verification against the running Supabase stack.
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:54999'
$anon = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH'

function Login($email, $password) {
  $body = @{ email = $email; password = $password; gotrue_meta_security = @{} } | ConvertTo-Json
  $r = Invoke-RestMethod -Method Post -Uri "$base/auth/v1/token?grant_type=password" `
    -Headers @{ apikey = $anon; 'Content-Type' = 'application/json' } -Body $body
  return $r.access_token
}

function Rest($method, $path, $token, $body = $null) {
  try {
    $h = @{ apikey = $anon; Authorization = "Bearer $token" }
    if ($body) { $h['Content-Type'] = 'application/json'; $json = ($body | ConvertTo-Json -Depth 5) } else { $json = $null }
    $resp = Invoke-WebRequest -Method $method -Uri "$base/rest/v1/$path" -Headers $h -Body $json -UseBasicParsing
    return "HTTP $($resp.StatusCode) :: $($resp.Content)"
  } catch {
    $code = $_.Exception.Response.StatusCode.value__
    $msg = if ($_.ErrorDetails.Message) { $_.ErrorDetails.Message } else { $_.Exception.Message }
    return "HTTP $code :: $msg"
  }
}

function SelectCount($token, $path) {
  try {
    $resp = Invoke-WebRequest -Method Get -Uri "$base/rest/v1/$path" `
      -Headers @{ apikey = $anon; Authorization = "Bearer $token"; Prefer = 'count=exact' } -UseBasicParsing
    $cr = $resp.Headers['Content-Range']
    return $cr
  } catch {
    return "HTTP $($_.Exception.Response.StatusCode.value__)"
  }
}

$admin = Login 'admin@rems-dev.test' 'password123'
$staff = Login 'staff@rems-dev.test' 'password123'
Write-Host "ADMIN token acquired: $($admin.Substring(0,20))..."
Write-Host "STAFF token acquired: $($staff.Substring(0,20))..."

Write-Host "`n== ADMIN: counts over the shared company data =="
Write-Host "customers      -> $(SelectCount $admin 'customers?select=id')"
Write-Host "projects       -> $(SelectCount $admin 'projects?select=id')"
Write-Host "bmr_accounts   -> $(SelectCount $admin 'bmr_accounts?select=id')"
Write-Host "organizations  -> $(SelectCount $admin 'organizations?select=id')"
Write-Host "land_registers -> $(SelectCount $admin 'land_registrations?select=id')"

Write-Host "`n== STAFF (same company): shared visibility =="
Write-Host "customers      -> $(SelectCount $staff 'customers?select=id')"
Write-Host "bmr_accounts   -> $(SelectCount $staff 'bmr_accounts?select=id')"
Write-Host "organizations  -> $(SelectCount $staff 'organizations?select=id')"
Write-Host "audit_logs     -> $(SelectCount $staff 'audit_logs?select=id') (owner-scoped until Activity batch)"

Write-Host "`n== ADMIN: forged company_id on insert (must fail) =="
Write-Host (Rest 'Post' 'customers' $admin @{ full_name = 'Forged Co'; phone = 'x'; company_id = '00000000-0000-0000-0000-00000000000b' })

Write-Host "`n== ADMIN: forged owner_id on insert (must fail) =="
Write-Host (Rest 'Post' 'customers' $admin @{ full_name = 'Forged Owner'; phone = 'x'; owner_id = '00000000-0000-0000-0000-000000000099' })

Write-Host "`n== ADMIN: direct organizations INSERT (must fail - 00066 revokes DML) =="
Write-Host (Rest 'Post' 'organizations' $admin @{ name = 'Sneaky Company' })

Write-Host "`n== STAFF: create own-company customer (allowed; normal scope unchanged) =="
Write-Host (Rest 'Post' 'customers' $staff @{ full_name = 'Staff REST Customer (verify)'; phone = '017999' })

Write-Host "`n== STAFF: PATCH own profile company_id (must fail - 00069) =="
$staffId = (Invoke-RestMethod -Method Get -Uri "$base/auth/v1/user" -Headers @{ apikey = $anon; Authorization = "Bearer $staff" }).id
Write-Host "staff uid: $staffId"
Write-Host (Rest 'Patch' "profiles?id=eq.$staffId" $staff @{ company_id = '00000000-0000-0000-0000-00000000000b' })

Write-Host "`n== STAFF: PATCH own profile role (must fail - 00043/00063/00069) =="
Write-Host (Rest 'Patch' "profiles?id=eq.$staffId" $staff @{ role = 'ADMIN' })
