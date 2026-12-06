#!/usr/bin/env powershell
# Batch 4X — precise edits to the regression suites that still encode pieces
# of the pre-4X signup contract (00070 section 8 auto-attach / 00069 ADMIN
# company exemption). Every edit is a contract update, never a relaxation:
# each touched assertion still demands a DENIAL; only the denial's reason or
# the fixture's provenance changes to match 00073.
#
#   1. company_staff_normal_operations_test.sql  test 68 — the company_id
#      self-write stays denied, but 00073 raises a dedicated message
#      ("membership is provisioned by trusted infrastructure") instead of the
#      00069 role message (00069 allowed an ADMIN through; 00073 does not).
#   2. payments_direct_write_guard_test.sql — the STAFF fixture is a STAFF
#      MEMBER of the deployment company; pre-4X it got its membership from the
#      signup auto-attach, so 00073 requires the fixture to be provisioned
#      through the privileged channel explicitly (as seed.sql does).
#   3. profile_self_escalation_test.sql — test 13: onboarding now creates an
#      active, company-less STAFF profile (00073), never ADMIN, even when the
#      signup metadata carries a forged role/company_id.
$ErrorActionPreference = 'Stop'

function Edit-File([string]$path, [string]$old, [string]$new) {
  # here-strings inherit the script's CRLF endings; work in LF everywhere
  $old = ($old -replace "`r`n", "`n")
  $new = ($new -replace "`r`n", "`n")
  $r = [IO.File]::ReadAllText($path)
  # normalise to LF for matching (the suites are CRLF files), then restore
  $r = ($r -replace "`r`n", "`n")
  if (-not $r.Contains($old)) { throw "anchor not found in $path" }
  $r = $r.Replace($old, $new)
  $r = ($r -replace "`n", "`r`n")
  [IO.File]::WriteAllText($path, $r, (New-Object Text.UTF8Encoding($false)))
  Write-Host "edited: $(Split-Path $path -Leaf)"
}

$staff = 'e:\real-estate-management-system\supabase\tests\company_staff_normal_operations_test.sql'
$pay   = 'e:\real-estate-management-system\supabase\tests\payments_direct_write_guard_test.sql'
$esc   = 'e:\real-estate-management-system\supabase\tests\profile_self_escalation_test.sql'

# --- 1. staff normal operations: test 68 message contract -------------------
Edit-File $staff @'
  v_msg := public.sno_try(format('update public.profiles set company_id = %L::uuid where id = auth.uid()', public.sno_org_b_id()));
  perform public.t_assert(68, 'STAFF cannot change their own company (00069 guard intact)',
    (v_msg is not null and v_msg like '%only an active ADMIN may change role or is_active%'), coalesce(v_msg, 'NO ERROR - update succeeded'));
'@ @'
  -- Batch 4X / 00073 additionally makes membership infrastructure-only, so
  -- the denial carries its own message instead of the 00069 role message.
  v_msg := public.sno_try(format('update public.profiles set company_id = %L::uuid where id = auth.uid()', public.sno_org_b_id()));
  perform public.t_assert(68, 'STAFF cannot change their own company (00073: membership is infrastructure-only)',
    (v_msg is not null and v_msg like '%company membership is provisioned by trusted infrastructure%'), coalesce(v_msg, 'NO ERROR - update succeeded'));
'@

# --- 2. payments direct-write guard: fixture membership provenance ----------
Edit-File $pay @'
  update public.profiles set role = 'STAFF', phone = '01555555555' where id = v_staff;
'@ @'
  update public.profiles set role = 'STAFF', phone = '01555555555' where id = v_staff;
  -- Batch 4X (00073): signup no longer auto-attaches a new account to the
  -- deployment company. This fixture models a STAFF MEMBER of that company,
  -- so its membership is provisioned through the same privileged channel —
  -- the documented operator path, exactly as seed.sql provisions the dev staff.
  update public.profiles
     set company_id = (select id from public.organizations order by created_at limit 1)
   where id = v_staff and company_id is null;
'@

# --- 3. self-escalation: onboarding contract --------------------------------
Edit-File $esc @'
--   Onboarding: auth.users insert auto-creates a profile (00026) and a
--     direct SECURITY DEFINER/service-role INSERT still works.
'@ @'
--   Onboarding: auth.users insert auto-creates a profile (00026) — an active,
--     company-less STAFF row (Batch 4X / 00073) — and a direct SECURITY
--     DEFINER/service-role INSERT still works.
'@

Edit-File $esc @'
  -- Signup path: every new auth.users row triggers handle_new_user (SECURITY
  -- DEFINER INSERT into profiles). The guard is UPDATE-only, so this must
  -- still create the profile with role ADMIN + is_active true.
'@ @'
  -- Signup path: every new auth.users row triggers handle_new_user (SECURITY
  -- DEFINER INSERT into profiles). Batch 4X (00073): onboarding creates an
  -- ACTIVE STAFF profile with NO company — never ADMIN, never a member of
  -- any existing company — even when the signup metadata carries a forged
  -- role/company_id.
'@

Edit-File $esc @'
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"New Signup"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  perform public.t_assert(13, 'ONBOARDING: signup auto-creates active ADMIN profile (00026)',
    exists (select 1 from public.profiles p
             where p.id = v_new and p.role = 'ADMIN' and p.is_active), '');
'@ @'
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"full_name":"New Signup","role":"ADMIN","company_id":"deadbeef-0000-0000-0000-000000000000"}'::jsonb,
     'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  perform public.t_assert(13, 'ONBOARDING: signup auto-creates an active, company-less STAFF profile (00073)',
    exists (select 1 from public.profiles p
             where p.id = v_new and p.role = 'STAFF' and p.is_active and p.company_id is null), '');
'@

Write-Host 'All Batch 4X suite edits applied.'