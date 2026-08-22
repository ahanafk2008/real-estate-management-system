-- concurrency_bmr_cancel_test.sql — pgbench script: two sessions race to cancel
-- the SAME ACTIVE BMR (100). cancel_bmr locks the BMR row first, so exactly one
-- cancellation commits; the loser re-reads the BMR as CANCELLED and fails.
-- Invariant: BMR 100 CANCELLED with exactly one CANCEL audit.
--
-- Run with:
--   pgbench -n -c 2 -j 2 -t 1 -f concurrency_bmr_cancel_test.sql postgres
-- then verify the database state (see run_tests.ps1).

-- Bind this session to the seeded admin so require_admin's auth.uid() check
-- passes.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);

SELECT public.cancel_bmr(
  (SELECT id FROM public.bmr_accounts WHERE bmr_number = 100),
  'concurrent cancel test',
  '00000000-0000-0000-0000-000000000001');