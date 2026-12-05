-- concurrency_test.sql — pgbench script (REQ 14 / CASE 12: two admins racing to
-- allocate the SAME installment of the SAME BMR).
--
-- Both clients run record_payment in READ COMMITTED, which locks the BMR row
-- first. The loser re-reads the installment after the winner commits and is
-- rejected. Exactly one ACTIVE allocation for installment 5 must survive.
--
-- Run with:
--   pgbench -n -c 2 -j 2 -t 1 -f concurrency_test.sql postgres
-- then verify the database state (see run_tests.ps1):
--   1 ACTIVE allocation for installment 5, 1 payment with notes 'concurrency test'.

-- Bind this session to the seeded admin so require_admin's auth.uid() check
-- passes (Stage 3.5 audit #1).
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);

SELECT public.record_payment(
  (SELECT id FROM public.bmr_accounts WHERE bmr_number = '100'),
  2800.00, CURRENT_DATE, 'CASH',
  jsonb_build_array(
    jsonb_build_object(
      'type', 'INSTALLMENT',
      'target_id',
        (SELECT i.id FROM public.installments i
          JOIN public.bmr_accounts b ON b.id = i.bmr_id
         WHERE b.bmr_number = '100' AND i.installment_no = 5),
      'amount', 2800.00,
      'bmr_property_id', NULL
    )
  ),
  '00000000-0000-0000-0000-000000000001',
  p_notes => 'concurrency test'
);
