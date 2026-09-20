-- concurrency_promote_test.sql — pgbench script: two ADMIN sessions race to
-- promote the SAME STAFF account. promote_staff_to_admin locks the target
-- profile row first (FOR UPDATE), so exactly one STAFF → ADMIN transition
-- commits; the loser re-reads the row as ADMIN and fails ("already an ADMIN").
-- Invariant: the target ends role=ADMIN with exactly ONE ROLE_PROMOTE audit
-- row (verified by run_tests.ps1 after the run).
--
-- Run with:
--   pgbench -n -c 2 -j 2 -t 1 -f concurrency_promote_test.sql postgres
--
-- Fixture prerequisites (applied by run_tests.ps1 before the run):
--   * seeded ADMIN  ...0001 = active ADMIN with mfa_enrolled_at set
--   * seeded STAFF  ...0002 = active STAFF with mfa_enrolled_at set

-- Bind this session to the seeded ADMIN so require_admin's auth.uid() check
-- passes (same pattern as concurrency_bmr_cancel_test.sql).
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);

SELECT public.promote_staff_to_admin('00000000-0000-0000-0000-000000000002'::uuid);
