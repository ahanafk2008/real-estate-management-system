-- concurrency_bmr_test.sql — pgbench script: two sessions race to link the SAME
-- AVAILABLE property (303). link_plot_to_bmr locks the property row first, so
-- exactly one link commits; the loser re-reads the property as BOOKED and fails,
-- rolling back its whole transaction (including its BMR creation).
-- Invariant: property 303 has exactly one ACTIVE bmr_properties link and is BOOKED.
--
-- Run with:
--   pgbench -n -c 2 -j 2 -t 1 -f concurrency_bmr_test.sql postgres
-- then verify the database state (see run_tests.ps1).

-- Bind this session to the seeded admin so require_admin's auth.uid() check
-- passes.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);

\if :client_id = 0
SELECT public.link_plot_to_bmr(
  (SELECT public.create_bmr('00000000-0000-0000-0000-000000000200',
      '00000000-0000-0000-0000-000000000100', 2800.00,
      '00000000-0000-0000-0000-000000000001')),
  '00000000-0000-0000-0000-000000000303', CURRENT_DATE, 50000.00,
  '00000000-0000-0000-0000-000000000001');
\else
SELECT public.link_plot_to_bmr(
  (SELECT public.create_bmr('00000000-0000-0000-0000-000000000201',
      '00000000-0000-0000-0000-000000000100', 2800.00,
      '00000000-0000-0000-0000-000000000001')),
  '00000000-0000-0000-0000-000000000303', CURRENT_DATE, 50000.00,
  '00000000-0000-0000-0000-000000000001');
\endif
