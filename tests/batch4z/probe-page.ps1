$api  = 'http://127.0.0.1:54999/auth/v1'
$rest = 'http://127.0.0.1:54999/rest/v1'
$anon = ((Get-Content .env.local | Where-Object { $_ -match '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' }) -replace '^NEXT_PUBLIC_SUPABASE_ANON_KEY=', '').Trim()
$db   = 'supabase_db_real-estate-management-system'
$PW   = 'Qa4zP2!passw0rd'

$email = (docker exec $db psql -U postgres -d postgres -t -A -c "select u.email from auth.users u join public.profiles p on p.id=u.id where u.email like 'qa4z-p2-admin-%' and p.role='ADMIN' and p.company_id is not null and u.email_confirmed_at is not null order by u.created_at desc limit 1").Trim()
Write-Host "admin=$email"
$body = @{ email = $email; password = $PW } | ConvertTo-Json
$t = (Invoke-WebRequest -Method Post -Uri "$api/token?grant_type=password" -Headers @{ apikey = $anon; 'Content-Type' = 'application/json' } -Body $body -SkipHttpErrorCheck).Content | ConvertFrom-Json
$tok = $t.access_token
Write-Host "token?=$([bool]$tok)"
$r = Invoke-WebRequest -Method Post -Uri "$rest/rpc/create_staff_invitation" -Headers @{ apikey = $anon; Authorization = "Bearer $tok"; 'Content-Type' = 'application/json' } -Body '{"p_expires_in":"7 days"}' -SkipHttpErrorCheck
Write-Host "create=$($r.StatusCode)"
$inv = ($r.Content | ConvertFrom-Json) -as [string]
Write-Host "inv=$inv"
$companyB = (docker exec $db psql -U postgres -d postgres -t -A -c "select id from public.organizations where id <> (select company_id from public.profiles where id=(select id from auth.users where email='$email')) limit 1").Trim()
$url = "http://localhost:3000/invite?token=$inv&company_id=$companyB&role=ADMIN"
$p = Invoke-WebRequest -Uri $url -SkipHttpErrorCheck
Write-Host "page=$($p.StatusCode) len=$($p.Content.Length)"
$html = $p.Content
$visible = [regex]::Replace($html, '(?s)<script.*?</script>', '')
$visible = [regex]::Replace($visible, '(?s)<style.*?</style>', '')
Write-Host "visibleLen=$($visible.Length) (raw=$($html.Length))"
Write-Host ("VISIBLE contains 'ADMIN' (cs) = {0}" -f $visible.Contains('ADMIN'))
Write-Host ("VISIBLE contains 'STAFF' (cs) = {0}" -f $visible.Contains('STAFF'))
Write-Host ("VISIBLE contains companyB uuid = {0}" -f $visible.Contains($companyB))
Write-Host ("RAW    contains 'token_hash'    = {0}" -f $html.Contains('token_hash'))
foreach ($x in [regex]::Matches($visible, '.{0,50}[Aa][Dd][Mm][Ii][Nn].{0,50}')) { Write-Host ("  ADMCTX: " + $x.Value) }
$nameA = (docker exec $db psql -U postgres -d postgres -t -A -c "select name from public.organizations where id = (select company_id from public.profiles where id=(select id from auth.users where email='$email'))").Trim()
Write-Host ("VISIBLE contains nameA '{0}' = {1}" -f $nameA, $visible.Contains($nameA))
Write-Host "--- extra-arg RPC signature probe ---"
$q = Invoke-WebRequest -Method Post -Uri "$rest/rpc/get_staff_invitation_details" -Headers @{ apikey = $anon; 'Content-Type' = 'application/json' } -Body (@{ p_token = $inv; company_id = $companyB } | ConvertTo-Json -Compress) -SkipHttpErrorCheck
Write-Host "extra-arg status=$($q.StatusCode) body=$($q.Content.Substring(0, [Math]::Min(160, $q.Content.Length)))"
$q2 = Invoke-WebRequest -Method Post -Uri "$rest/rpc/get_staff_invitation_details" -Headers @{ apikey = $anon; 'Content-Type' = 'application/json' } -Body (@{ p_token = $inv } | ConvertTo-Json -Compress) -SkipHttpErrorCheck
Write-Host "correct status=$($q2.StatusCode) body=$($q2.Content)"


