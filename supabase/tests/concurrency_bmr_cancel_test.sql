-- concurrency_bmr_cancel_test.sql — pgbench script: two sessions race to cancel
-- the SAME ACTIVE zero-payment BMR (:bmr_no). cancel_bmr locks the BMR row
-- first, so exactly one cancellation commits; the loser re-reads the BMR as
-- CANCELLED and fails.
-- Invariant: the fixture BMR ends CANCELLED with exactly one CANCEL audit.
--
-- F-A (00057): a BMR that holds refundable/paid customer money (any ACTIVE
-- payment allocation) is no longer cancellable. The fixture BMR is therefore
-- created zero-payment by run_tests.ps1 and passed in via -D.
--
-- Run with:
--   pgbench -n -c 2 -j 2 -t 1 -D bmr_no=<fixture-bmr-number> \
--          -f concurrency_bmr_cancel_test.sql postgres
-- then verify the database state (see run_tests.ps1).

-- Bind this session to the seeded admin so require_admin's auth.uid() check
-- passes.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);

SELECT public.cancel_bmr(
  (SELECT id FROM public.bmr_accounts WHERE bmr_number = cast(:bmr_no as text)),
  'concurrent cancel test',
  '00000000-0000-0000-0000-000000000001');