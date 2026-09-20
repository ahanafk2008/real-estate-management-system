$ErrorActionPreference = 'Stop'
$api  = 'http://127.0.0.1:54999/auth/v1'
$rest = 'http://127.0.0.1:54999/rest/v1'
$anon = ((Get-Content .env.local | Where-Object { $_ -match '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' }) -replace '^NEXT_PUBLIC_SUPABASE_ANON_KEY=', '').Trim()
$svc  = ((Get-Content .env.local | Where-Object { $_ -match '^SUPABASE_SERVICE_ROLE_KEY=' }) -replace '^SUPABASE_SERVICE_ROLE_KEY=', '').Trim()
$db   = 'supabase_db_real-estate-management-system'
$PW   = 'Qa4zP2!passw0rd'
$ts   = [int][double]::Parse((Get-Date -UFormat %s))
$A    = "qa4z-dbg-admin-$ts@rems-dev.test"

function Sql([string]$q) {
  $out = docker exec $db psql -U postgres -d postgres -t -A -c $q 2>&1
  return ($out -join "`n").Trim()
}
function SignIn([string]$email) {
  $body = @{ email = $email; password = $PW } | ConvertTo-Json
  $r = Invoke-WebRequest -Method Post -Uri "$api/token?grant_type=password" -Headers @{ apikey = $anon; 'Content-Type' = 'application/json' } -Body $body -SkipHttpErrorCheck
  if ([int]$r.StatusCode -ne 200) { Write-Host "  SIGNIN $($r.StatusCode): $($r.Content)"; return $null }
  return ($r.Content | ConvertFrom-Json).access_token
}
function Rpc([string]$token, [string]$fn, $body) {
  $headers = @{ apikey = $anon; 'Content-Type' = 'application/json' }
  if ($token) { $headers.Authorization = "Bearer $token" }
  $r = Invoke-WebRequest -Method Post -Uri "$rest/rpc/$fn" -Headers $headers -Body ($body | ConvertTo-Json -Compress) -SkipHttpErrorCheck
  return @{ status = [int]$r.StatusCode; body = $r.Content }
}

# bootstrap an ADMIN via public signup
$body = @{ email = $A; password = $PW; data = @{ full_name = 'QA Dbg Admin' } } | ConvertTo-Json -Depth 6
$r = Invoke-WebRequest -Method Post -Uri "$api/signup" -Headers @{ apikey = $anon; 'Content-Type' = 'application/json' } -Body $body -SkipHttpErrorCheck
Write-Host "signup status=$($r.StatusCode)"
$id = Sql "select id from auth.users where email = '$A'"
$null = Invoke-WebRequest -Method Put -Uri "$api/admin/users/$id" -Headers @{ apikey = $svc; Authorization = "Bearer $svc"; 'Content-Type' = 'application/json' } -Body '{"email_confirm":true}' -SkipHttpErrorCheck

for ($i = 1; $i -le 3; $i++) {
  $t = SignIn $A
  Write-Host "signin #$i token? $([bool]$t)"
  $res = Rpc $t 'create_staff_invitation' @{ p_expires_in = '7 days' }
  Write-Host "  create #$i status=$($res.status) body=$($res.body)"
  $tok = $res.body | ConvertFrom-Json
  Write-Host "  parsed type=$($tok.GetType().Name)"
  $row = Sql "select id::text || '|' || expires_at::text from public.company_invitations where token_hash = encode(extensions.digest('$tok','sha256'),'hex')"
  Write-Host "  row=$row"
}
