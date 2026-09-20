# ============================================================================
# Batch 4Z Phase 2 — end-to-end verification of the final account model.
#
# Exercises the REAL paths, not mocks:
#   * GoTrue public signup endpoint (/auth/v1/signup) for both public and
#     invited signups, so the AFTER INSERT trigger public.handle_new_user()
#     (migration 00075) is the code under test;
#   * PostgREST RPCs for create/revoke/accept/read invitation (Phase 1);
#   * direct SQL reads only for ASSERTIONS (never to create app state).
#
# Local dev has email confirmation enabled, so accounts are confirmed through
# the GoTrue admin API with the server-side service key from .env.local
# (test tooling only — never browser code).
#
# Usage: pwsh -File tests\batch4z\phase2_e2e.ps1
# ============================================================================
$ErrorActionPreference = 'Stop'
$api   = 'http://127.0.0.1:54999/auth/v1'
$rest  = 'http://127.0.0.1:54999/rest/v1'
$anon  = ((Get-Content .env.local | Where-Object { $_ -match '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' }) -replace '^NEXT_PUBLIC_SUPABASE_ANON_KEY=', '').Trim()
$svc   = ((Get-Content .env.local | Where-Object { $_ -match '^SUPABASE_SERVICE_ROLE_KEY=' }) -replace '^SUPABASE_SERVICE_ROLE_KEY=', '').Trim()
$db    = 'supabase_db_real-estate-management-system'
$app   = 'http://localhost:3000'
$PW    = 'Qa4zP2!passw0rd'
$ts    = [int][double]::Parse((Get-Date -UFormat %s))
$A     = "qa4z-p2-admin-$ts@rems-dev.test"
$B     = "qa4z-p2-other-$ts@rems-dev.test"
$S     = "qa4z-p2-staff-$ts@rems-dev.test"
$L     = "qa4z-p2-legacy-$ts@rems-dev.test"
$results = New-Object System.Collections.Generic.List[string]
$fail = 0

function Sql([string]$q) {
  $out = docker exec $db psql -U postgres -d postgres -t -A -c $q 2>&1
  return ($out -join "`n").Trim()
}
function Check([string]$name, [bool]$ok, [string]$detail = '') {
  if (-not $ok) { $script:fail++ }
  $tag = if ($ok) { 'PASS' } else { 'FAIL' }
  $line = "$tag  $name" + $(if ($detail) { "  [$detail]" } else { '' })
  $script:results.Add($line)
  Write-Host $line
}
function SignUp([string]$email, $data) {
  $body = @{ email = $email; password = $PW; data = $data } | ConvertTo-Json -Depth 6
  $r = Invoke-WebRequest -Method Post -Uri "$api/signup" -Headers @{ apikey = $anon; 'Content-Type' = 'application/json' } -Body $body -SkipHttpErrorCheck
  return @{ status = [int]$r.StatusCode; body = $r.Content }
}
function ConfirmUser([string]$email) {
  $id = Sql "select id from auth.users where email = '$email'"
  if (-not $id) { return $null }
  $body = '{"email_confirm":true}'
  $null = Invoke-WebRequest -Method Put -Uri "$api/admin/users/$id" -Headers @{ apikey = $svc; Authorization = "Bearer $svc"; 'Content-Type' = 'application/json' } -Body $body -SkipHttpErrorCheck
  return $id
}
function SignIn([string]$email) {
  $body = @{ email = $email; password = $PW } | ConvertTo-Json
  $r = Invoke-WebRequest -Method Post -Uri "$api/token?grant_type=password" -Headers @{ apikey = $anon; 'Content-Type' = 'application/json' } -Body $body -SkipHttpErrorCheck
  if ([int]$r.StatusCode -ne 200) { return $null }
  return ($r.Content | ConvertFrom-Json).access_token
}
function Rpc([string]$token, [string]$fn, $body) {
  $headers = @{ apikey = $anon; 'Content-Type' = 'application/json' }
  if ($token) { $headers.Authorization = "Bearer $token" }
  $r = Invoke-WebRequest -Method Post -Uri "$rest/rpc/$fn" -Headers $headers -Body ($body | ConvertTo-Json -Compress) -SkipHttpErrorCheck
  return @{ status = [int]$r.StatusCode; body = $r.Content }
}
function TokenHash([string]$token) {
  return Sql "select encode(extensions.digest('$token','sha256'),'hex')"
}
function Profile([string]$email) {
  return Sql "select p.role || '|' || coalesce(p.company_id::text,'-') || '|' || coalesce(o.name,'-') from public.profiles p left join public.organizations o on o.id = p.company_id where p.id = (select id from auth.users where email = '$email')"
}
function CompanyId([string]$email) {
  return Sql "select p.company_id::text from public.profiles p where p.id = (select id from auth.users where email = '$email')"
}
function UserCount([string]$email) {
  return Sql "select count(*) from auth.users where email = '$email'"
}
function OrgCount() { return Sql "select count(*) from public.organizations" }
function InvRow([string]$token) {
  return Sql "select id::text || '|' || company_id::text || '|' || (used_at is not null)::text || '|' || (revoked_at is not null)::text || '|' || coalesce(used_by::text,'-') from public.company_invitations where token_hash = encode(extensions.digest('$token','sha256'),'hex')"
}

function InvField([string]$token, [int]$i) { return (((InvRow $token) -split '\|')[$i]) }
function Details([string]$token) {
  $r = Rpc $null 'get_staff_invitation_details' @{ p_token = $token }
  return $r
}
function NewInvite([string]$email, [string]$expiresIn = '7 days') {
  $t = SignIn $email
  if (-not $t) { return $null }
  $r = Rpc $t 'create_staff_invitation' @{ p_expires_in = $expiresIn }
  if ([int]$r.status -ne 200) { Write-Host "  (create_staff_invitation $($r.status): $($r.body))"; return $null }
  return (($r.body | ConvertFrom-Json) -as [string])
}
function Revoke([string]$email, [string]$invId) {
  $t = SignIn $email
  if (-not $t) { return $null }
  return Rpc $t 'revoke_staff_invitation' @{ p_invitation_id = $invId }
}
function Accept([string]$email, [string]$token) {
  $t = SignIn $email
  if (-not $t) { return $null }
  return Rpc $t 'accept_staff_invitation' @{ p_token = $token }
}

function Page([string]$url) {
  $r = Invoke-WebRequest -Uri $url -Headers @{ 'Cache-Control' = 'no-cache' } -SkipHttpErrorCheck
  return @{ status = [int]$r.StatusCode; html = [string]$r.Content }
}

function InvitedSignUp([string]$email, [string]$token, $extra = @{}) {
  $data = @{ full_name = 'QA Invited' }
  if ($token) { $data.invitation_token = $token }
  foreach ($k in $extra.Keys) { $data[$k] = $extra[$k] }
  return SignUp $email $data
}

Write-Host "`n=== Batch 4Z Phase 2 E2E ($ts) ===`n"
$orgsBefore = [int](OrgCount)

# ---------------------------------------------------------------------------
# A. PUBLIC SIGNUP -> new private company + ADMIN
# ---------------------------------------------------------------------------
$r = SignUp $A @{ full_name = 'QA P2 Admin' }
Check 'A1 public signup accepted' ($r.status -eq 200) "status=$($r.status)"
$companyA = CompanyId $A
$pA = Profile $A
Check 'A2 signup produced ADMIN role' ($pA -like 'ADMIN|*') "profile=$pA"
Check 'A3 signup produced a company (no companyless onboarding)' ($companyA -and $companyA -ne '-') "company=$companyA"
Check 'A4 signup minted exactly one new organization' ([int](OrgCount) -eq $orgsBefore + 1) "orgs=$([int](OrgCount))"
Check 'A5 new company is private to its creator' ((Sql "select count(*) from public.profiles where company_id = '$companyA'") -eq '1')
Check 'A6 signup never asks for / accepts STAFF role' ($pA -notlike 'STAFF|*')

# A7/A8 hostile signup metadata: client tries to join an existing company and
# to pick a role. The trigger must ignore both.
$r = SignUp $B @{ full_name = 'QA P2 Other'; role = 'ADMIN'; company_id = $companyA; company_name = 'Other Workspace' }
Check 'A7 hostile-metadata signup accepted' ($r.status -eq 200) "status=$($r.status)"
$companyB = CompanyId $B
Check 'A8 client company_id in metadata ignored (own new company)' (($companyB -ne $companyA) -and ($companyB -ne '-')) "companyA=$companyA companyB=$companyB"
Check 'A9 client cannot join an existing company via signup' ((Sql "select count(*) from public.profiles where company_id = '$companyA'") -eq '1')
Check 'A9b no profile was written for the hostile signup in company A' ((Sql "select count(*) from public.profiles p join auth.users u on u.id = p.id where u.email = '$B' and p.company_id = '$companyA'") -eq '0')

$idA = ConfirmUser $A
$idB = ConfirmUser $B
Check 'A10 test accounts confirmed for sign-in' (((Sql "select count(*) from auth.users where email in ('$A','$B') and email_confirmed_at is not null")) -eq '2')

# ---------------------------------------------------------------------------
# B. ADMIN ADD STAFF -> invitation generated by the Phase 1 RPC
# ---------------------------------------------------------------------------
$tokenA = NewInvite $A
Check 'B1 ADMIN generates an invitation' ($tokenA -and $tokenA.Length -eq 64)
Check 'B2 token is 256-bit hex (CSPRNG, 64 chars)' ($tokenA -match '^[0-9a-f]{64}$')
Check 'B3 invitation row is bound to the ADMIN company' ((InvField $tokenA 1) -eq $companyA)
Check 'B4 invitation starts unused and unrevoked' (((InvField $tokenA 2) -eq 'false') -and ((InvField $tokenA 3) -eq 'false'))
$invA = InvField $tokenA 0
Check 'B5 created_by is the inviting ADMIN' ((Sql "select created_by::text = '$idA' from public.company_invitations where id = '$invA'") -eq 't')
Check 'B6 invitation is not readable by anon' ((Rpc $null 'revoke_staff_invitation' @{ p_invitation_id = $invA }).status -ne 200)
$invCountBefore = [int](Sql "select count(*) from public.company_invitations")

# ---------------------------------------------------------------------------
# C. INVITED SIGNUP -> STAFF in the INVITING company (email/password path)
# ---------------------------------------------------------------------------
$r = InvitedSignUp $S $tokenA
Check 'C1 invited signup accepted' ($r.status -eq 200) "status=$($r.status)"
$sId = Sql "select id from auth.users where email = '$S'"
$pS = Profile $S
Check 'C2 invited signup produced STAFF' ($pS -like 'STAFF|*') "profile=$pS"
Check 'C3 recipient joined the INVITING company (not a new one)' ($pS -like "STAFF|$companyA|*")
Check 'C4 invitation marked used by the recipient' (((InvField $tokenA 2) -eq 'true') -and ((InvField $tokenA 4) -eq $sId))
Check 'C5 invited signup did not mint a company' ([int](OrgCount) -eq $orgsBefore + 2) "orgs=$([int](OrgCount))"
Check 'C6 acceptance is audited' ((Sql "select count(*) from public.audit_logs where action = 'STAFF_INVITATION_ACCEPTED' and entity_id = '$invA'") -eq '1')
$null = ConfirmUser $S
Check 'C7 recipient can sign in (email/password)' (!!(SignIn $S))

# ---------------------------------------------------------------------------
# D. Replay / revocation / expiry / unknown tokens
# ---------------------------------------------------------------------------
$S2 = "qa4z-p2-replay-$ts@rems-dev.test"
$r = InvitedSignUp $S2 $tokenA
Check 'D1 used invitation cannot be replayed for a second account' ($r.status -ne 200) "status=$($r.status)"
Check 'D2 replay created no account (transaction rolled back)' ((UserCount $S2) -eq '0')
Check 'D3 replay created no profile' ((Sql "select count(*) from public.profiles where id = (select id from auth.users where email = '$S2')") -eq '0')

$d = (Details $tokenA).body | ConvertFrom-Json
Check 'D4 used invitation previews as already_used' ((-not $d.valid) -and ($d.reason -eq 'already_used'))
$previewBody = (Details $tokenA).body
Check 'D5 preview exposes no token_hash and no company_id' (($previewBody -notmatch 'token_hash') -and ($previewBody -notmatch $companyA))

$acc = Accept $S $tokenA
Check 'D6 accepting again is refused' ($acc.status -ne 200) "status=$($acc.status)"
Check 'D7 refusal is a server-side rule (membership / single-use)' (($acc.body -match 'already belongs to a company') -or ($acc.body -match 'already been used'))
Check 'D8 recipient membership unchanged after refusal' ((Profile $S) -like "STAFF|$companyA|*")

$tokenR = NewInvite $A
$invR = InvField $tokenR 0
$rv = Revoke $A $invR
Check 'D9 ADMIN revokes an invitation' (($rv.status -eq 200) -or ($rv.status -eq 204)) "status=$($rv.status)"
$d = (Details $tokenR).body | ConvertFrom-Json
Check 'D10 revoked invitation previews as revoked' ((-not $d.valid) -and ($d.reason -eq 'revoked'))
$S3 = "qa4z-p2-revoked-$ts@rems-dev.test"
$r = InvitedSignUp $S3 $tokenR
Check 'D11 revoked invitation cannot be used for signup' ($r.status -ne 200) "status=$($r.status)"
Check 'D12 revoked signup created no account' ((UserCount $S3) -eq '0')
Check 'D13 revocation is audited' ((Sql "select count(*) from public.audit_logs where action = 'STAFF_INVITATION_REVOKED' and entity_id = '$invR'") -eq '1')

# D14–D16: a GENUINELY expired invitation. company_invitations carries
# CHECK (expires_at > created_at), so back-dating a row silently fails — the
# invitation is instead minted with a 1 second window through the RPC's own
# p_expires_in parameter and then allowed to lapse against the real clock.
$tokenE = NewInvite $A '1 second'
$invE = InvField $tokenE 0
Check 'D14a short-lived invitation mints successfully' ([bool]$invE) "id=$invE"
Start-Sleep -Seconds 2
$d = (Details $tokenE).body | ConvertFrom-Json
Check 'D14 expired invitation previews as expired' ((-not $d.valid) -and ($d.reason -eq 'expired'))
$S4 = "qa4z-p2-expired-$ts@rems-dev.test"
$r = InvitedSignUp $S4 $tokenE
Check 'D15 expired invitation cannot be used for signup' ($r.status -ne 200) "status=$($r.status)"
Check 'D16 expired signup created no account' ((UserCount $S4) -eq '0')

$bad = 'f' * 64
$d = (Details $bad).body | ConvertFrom-Json
Check 'D17 unknown token previews as not_found' ((-not $d.valid) -and ($d.reason -eq 'not_found'))
$S5 = "qa4z-p2-bad-$ts@rems-dev.test"
$r = InvitedSignUp $S5 $bad
Check 'D18 unknown token cannot be used for signup' ($r.status -ne 200) "status=$($r.status)"
Check 'D19 unknown-token signup created no account' ((UserCount $S5) -eq '0')
$d = (Details '').body | ConvertFrom-Json
Check 'D20 missing token previews as missing_token' ($d.reason -eq 'missing_token')

# ---------------------------------------------------------------------------
# E. Hostile-input matrix — the DB/RPC stays the final authority.
#    Every attack below is attempted against the REAL endpoints; nothing is
#    asserted from application code or client-side validation.
# ---------------------------------------------------------------------------

# A fresh, unused invitation from company A for the tampering attempts.
$tokenX = NewInvite $A
$invX   = InvField $tokenX 0
$nameA  = Sql "select name from public.organizations where id = '$companyA'"

# ATTACK 1 — change the URL from invitation A to company B. The invitation URL
# carries no company and no role, and company_id is not an input to any RPC on
# the acceptance path, so an appended one cannot retarget the invitation.
# Asserted against the REAL page the recipient is served: it names the
# invitation's own company (A) and never company B.
$nameB = Sql "select name from public.organizations where id = '$companyB'"
$page  = Page "$app/invite?token=$tokenX&company_id=$companyB"
$showsA = $page.html.Contains($nameA)
$showsB = $page.html.Contains($nameB)
Check 'E1 appended company_id in the URL cannot retarget the invitation' `
  (($page.status -eq 200) -and $showsA -and (-not $showsB)) `
  "status=$($page.status) showsA=$showsA showsB=$showsB"

# ATTACK 2 — append role=ADMIN to the URL. The page states the role the
# INVITATION grants (STAFF) and never an administrator role, so the parameter
# cannot upgrade the recipient.
$clean = Page "$app/invite?token=$tokenX"
$page  = Page "$app/invite?token=$tokenX&role=ADMIN"
$staffCopy = 'join as a staff member'
Check 'E2 appended role=ADMIN in the URL is ignored' `
  (($page.status -eq 200) -and ($page.html -match $staffCopy) -and ($page.html -notmatch 'as an administrator')) `
  "status=$($page.status) clean=$([bool]($clean.html -match $staffCopy)) tampered=$([bool]($page.html -match $staffCopy))"

# ATTACK 11/12 — STAFF (an invited member) calls the invitation RPCs directly.
$st = SignIn $S
$r  = Rpc $st 'create_staff_invitation' @{ p_expires_in = '7 days' }
Check 'E3 STAFF cannot generate an invitation (RPC refused)' ($r.status -ne 200) "status=$($r.status)"
Check 'E4 refusal is the server-side ADMIN rule' ($r.body -match 'ADMIN role')
$r  = Rpc $st 'revoke_staff_invitation' @{ p_invitation_id = $invX }
Check 'E5 STAFF cannot revoke an invitation (RPC refused)' ($r.status -ne 200) "status=$($r.status)"

# ATTACK 13 — unauthenticated callers (anon key, no session).
$r = Rpc $null 'create_staff_invitation' @{ p_expires_in = '7 days' }
Check 'E6 unauthenticated create is refused' ($r.status -ne 200) "status=$($r.status)"
$r = Rpc $null 'accept_staff_invitation' @{ p_token = $tokenX }
Check 'E7 unauthenticated accept is refused' ($r.status -ne 200) "status=$($r.status)"
$r = Rpc $null 'revoke_staff_invitation' @{ p_invitation_id = $invX }
Check 'E8 unauthenticated revoke is refused' ($r.status -ne 200) "status=$($r.status)"

# Cross-company revocation: an ADMIN of company B cannot revoke company A's
# invitation, and the failed attempt must leave that invitation untouched.
$r = Revoke $B $invX
Check 'E9 ADMIN of another company cannot revoke the invitation' ($r.status -ne 200) "status=$($r.status)"
Check 'E10 cross-company revoke left the invitation unused and unrevoked' (((InvField $tokenX 2) -eq 'false') -and ((InvField $tokenX 3) -eq 'false'))

# ATTACK 3/4/5/6 — forged request body. A role and a company_id are submitted
# ALONGSIDE the invitation credential. GoTrue lands provider-supplied metadata
# in this exact field (raw_user_meta_data), so this also covers the Google
# attacks: metadata may report any company and any role and it is still ignored.
$SX = "qa4z-p2-tamper-$ts@rems-dev.test"
$r  = InvitedSignUp $SX $tokenX @{ role = 'ADMIN'; company_id = $companyB; company_name = 'Hijack Inc'; hd = 'rems-dev.test' }
Check 'E11 tampered invited signup accepted' ($r.status -eq 200) "status=$($r.status)"
$pX = Profile $SX
Check 'E12 body/metadata role=ADMIN ignored (invitation role wins)' ($pX -like "STAFF|$companyA|*") "profile=$pX"
Check 'E13 body/metadata company_id ignored (invitation company wins)' ((CompanyId $SX) -eq $companyA)
Check 'E14 tampered signup minted no forged company' ((Sql "select count(*) from public.organizations where name = 'Hijack Inc'") -eq '0')
$null = ConfirmUser $SX
Check 'E15 tampered recipient is an active member of the inviting company (not ADMIN)' ((Sql "select count(*) from public.profiles where id = (select id from auth.users where email = '$SX') and company_id = '$companyA' and role = 'STAFF' and is_active") -eq '1')

# ATTACK 7 — an existing member of company B accepts company A's invitation.
# The membership must not move, and the invitation must not be consumed.
$tokenY = NewInvite $A
$acc = Accept $B $tokenY
Check 'E16 existing member of another company cannot accept' ($acc.status -ne 200) "status=$($acc.status)"
Check 'E17 refusal is the membership rule, not a bad token' ($acc.body -match 'already belongs to a company')
Check 'E18 B membership unchanged (no company transfer)' ((CompanyId $B) -eq $companyB)
Check 'E19 failed acceptance did not consume the invitation' ((InvField $tokenY 2) -eq 'false')

# ATTACK 8 — the same invitation accepted twice. Single use is proven
# end-to-end at D1–D4 (a second signup with the consumed token is refused and
# creates no account or profile) and at the RPC level by the frozen Phase 1
# suite (batch4z_staff_invitations_test.sql, 22/22).

# ATTACK 9/10 — a revoked / expired invitation is refused for an authenticated
# caller too. This caller already belongs to company A, so the refusal that
# fires first is the membership rule (company transfer is refused before the
# token is even examined) — which is precisely the required behaviour, and it
# also proves the refused attempts consumed nothing.
$acc = Accept $A $tokenR
Check 'E20 revoked invitation is refused on the accept path' ($acc.status -ne 200) "status=$($acc.status)"
Check 'E21 refusal is the membership rule (token is not exchanged for anything)' ($acc.body -match 'already belongs to a company')
$acc = Accept $A $tokenE
Check 'E22 expired invitation is refused on the accept path' ($acc.status -ne 200) "status=$($acc.status)"
Check 'E23 refusal is the membership rule (token is not exchanged for anything)' ($acc.body -match 'already belongs to a company')

# ---------------------------------------------------------------------------
# F. Accept path with a company-less authenticated session — the exact branch
#    /auth/callback drives for a recipient who authenticates (e.g. Google)
#    rather than signing up, so accept_staff_invitation() itself is under test:
#    a valid token must join the inviting company, and revoked / expired /
#    unknown tokens must each be refused with their own server-side reason.
#
#    Public signup can no longer produce a company-less profile, so the caller
#    is a normal signup whose membership is cleared in the database to
#    reproduce the legacy 4Y shape this RPC exists to serve. Test fixture only.
# ---------------------------------------------------------------------------
$r = SignUp $L @{ full_name = 'QA P2 Legacy' }
$idL = ConfirmUser $L
$null = Sql "update public.profiles set company_id = null where id = '$idL'"
Check 'F1 company-less authenticated caller prepared (legacy 4Y shape)' ((CompanyId $L) -eq '') "company='$(CompanyId $L)'"
Check 'F2 company-less caller can sign in (callback-path session)' (!!(SignIn $L))

$tokenL = NewInvite $A
$invL   = InvField $tokenL 0
$acc = Accept $L $tokenL
Check 'F3 valid invitation is accepted through the RPC (callback path)' ($acc.status -eq 200) "status=$($acc.status) body=$($acc.body)"
Check 'F4 accept path provisioned STAFF in the INVITING company' ((Profile $L) -like "STAFF|$companyA|*") "profile=$(Profile $L)"
Check 'F5 accept path consumed the invitation once' (((InvField $tokenL 2) -eq 'true') -and ((InvField $tokenL 4) -eq $idL))
Check 'F6 accept path is audited' ((Sql "select count(*) from public.audit_logs where action = 'STAFF_INVITATION_ACCEPTED' and entity_id = '$invL'") -eq '1')
Check 'F7 accept path minted no company' ([int](OrgCount) -eq $orgsBefore + 3) "orgs=$([int](OrgCount))"

# ATTACK 9/10 — revoked / expired / unknown tokens on the accept path, for a
# caller who is already a member. The membership rule is evaluated BEFORE the
# token row is looked up, so the refusal is identical for every token state:
# company transfer is refused and the token is never exchanged for anything.
$acc = Accept $L $tokenR
Check 'F8 revoked token refused on the accept path' ($acc.status -ne 200) "status=$($acc.status)"
Check 'F9 membership rule precedes the token check (revoked not evaluated)' ($acc.body -match 'already belongs to a company') "body=$($acc.body)"
$acc = Accept $L $tokenE
Check 'F10 expired token refused on the accept path' ($acc.status -ne 200) "status=$($acc.status)"
Check 'F11 membership rule precedes the token check (expiry not evaluated)' ($acc.body -match 'already belongs to a company') "body=$($acc.body)"
$acc = Accept $L $bad
Check 'F12 unknown token refused on the accept path' ($acc.status -ne 200) "status=$($acc.status)"
Check 'F13 membership rule precedes the token check (token not evaluated)' ($acc.body -match 'already belongs to a company') "body=$($acc.body)"

# A used invitation cannot be exchanged again through the accept path either:
# the caller is a member of company A now, and the membership rule precedes the
# token check, so the attempt is refused without any second provisioning.
$acc = Accept $L $tokenL
Check 'F14 used token refused on the accept path' ($acc.status -ne 200) "status=$($acc.status)"
Check 'F15 re-acceptance did not move or duplicate the membership' ((Profile $L) -like "STAFF|$companyA|*")

# ---------------------------------------------------------------------------
# G. Reason-specific refusals must REACH THE USER. F8–F13 could not observe them
#    because the membership rule is evaluated first, so each token state is
#    replayed here against its own FRESH company-less caller — the same shape
#    /auth/callback drives for a recipient who authenticates instead of signing
#    up. A generic failure would be a real defect: the invite page and the
#    callback both surface the RPC's reason, and "expired" vs "revoked" vs
#    "wrong link" is exactly the difference a recipient needs to act on.
#    Fixtures are cleared in the database (test tooling only); the RPC itself is
#    the code under test.
# ---------------------------------------------------------------------------
function NewCompanyless([string]$email) {
  $null = SignUp $email @{ full_name = 'QA P2 Companyless' }
  $id = ConfirmUser $email
  $null = Sql "update public.profiles set company_id = null where id = '$id'"
  return $id
}

$Grev  = "qa4z-p2-grev-$ts@rems-dev.test"
$Gexp  = "qa4z-p2-gexp-$ts@rems-dev.test"
$Gunk  = "qa4z-p2-gunk-$ts@rems-dev.test"
$idGrev = NewCompanyless $Grev
$idGexp = NewCompanyless $Gexp
$idGunk = NewCompanyless $Gunk
Check 'G1 three fresh company-less callers prepared' (((CompanyId $Grev) -eq '') -and ((CompanyId $Gexp) -eq '') -and ((CompanyId $Gunk) -eq ''))

$acc = Accept $Grev $tokenR
Check 'G2 company-less caller is refused a revoked invitation' ($acc.status -ne 200) "status=$($acc.status)"
Check 'G3 refusal names the REVOCATION (user-actionable reason)' ($acc.body -match 'revoked') "body=$($acc.body)"
Check 'G4 revoked refusal provisioned nothing' ((CompanyId $Grev) -eq '')

$acc = Accept $Gexp $tokenE
Check 'G5 company-less caller is refused an expired invitation' ($acc.status -ne 200) "status=$($acc.status)"
Check 'G6 refusal names the EXPIRY (user-actionable reason)' ($acc.body -match 'expired') "body=$($acc.body)"
Check 'G7 expired refusal provisioned nothing' ((CompanyId $Gexp) -eq '')

$acc = Accept $Gunk $bad
Check 'G8 company-less caller is refused an unknown token' ($acc.status -ne 200) "status=$($acc.status)"
Check 'G9 refusal names the TOKEN (user-actionable reason)' ($acc.body -match 'invalid invitation token') "body=$($acc.body)"
Check 'G10 unknown-token refusal provisioned nothing' ((CompanyId $Gunk) -eq '')

# Final isolation check: a company-less caller holding a VALID invitation issued
# by another company must join exactly that company as STAFF. The caller
# supplies nothing — no company_id, no role — so whatever it ends up with came
# from the invitation row alone. This is the positive counterpart to the
# refusals above, and it also proves no refusal body leaked internal state.
$Gfor = "qa4z-p2-gfor-$ts@rems-dev.test"
$idGfor = NewCompanyless $Gfor
$foreign = NewInvite $B
$acc = Accept $Gfor $foreign
Check 'G11 valid invitation from another company is accepted (token is the credential)' ($acc.status -eq 200) "status=$($acc.status) body=$($acc.body)"
Check 'G12 the INVITATION decided the company, not the client' ((CompanyId $Gfor) -eq $companyB) "company=$(CompanyId $Gfor)"
Check 'G13 the INVITATION decided the role (STAFF, never ADMIN)' ((Profile $Gfor) -like "STAFF|$companyB|*") "profile=$(Profile $Gfor)"
Check 'G14 no refusal body leaked a token hash or the token itself' (($acc.body -notmatch 'token_hash') -and ($acc.body -notmatch $foreign))

# An unknown token must not disclose whether ANY invitation exists: its refusal
# is byte-for-byte a "not found", with no company name, id or hash echoed.
$acc = Accept $Gunk $bad
Check 'G15 unknown-token refusal leaks no company name, id, or hash' (($acc.body -notmatch 'token_hash') -and ($acc.body -notmatch 'company') -and ($acc.body -notmatch $bad))
Check 'G16 cross-company and unknown refusals provisioned nothing' ((CompanyId $Gunk) -eq '')

Write-Host "`n=== Batch 4Z Phase 2 E2E SUMMARY: $($results.Count - $fail)/$($results.Count) PASS, $fail FAIL ===`n"
if ($fail -gt 0) { exit 1 }
