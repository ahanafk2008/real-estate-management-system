-- concurrency_edit_test.sql — pgbench script (REQ 14 / CASE 12: STAGE 6B
-- concurrent edit/allocation safety).
--
-- Client 0 EDITS the seeded cheque payment (currently funding installment 4)
-- and re-allocates it to installments 6 + 7. Client 1 RECORDS a new payment
-- targeting installment 6. edit_payment locks the payment row then the BMR;
-- record_payment locks the BMR first. Whichever commits first funds
-- installment 6; the loser is rejected by apply_allocation_plan, whose cap
-- (installment row lock + transactionally maintained paid_amount cache;
-- 00034/00070) refuses to over-fund an installment. The obsolete
-- uq_active_installment_alloc index was dropped by 00078.
--
-- Run with:
--   pgbench -n -c 2 -j 2 -t 1 -f concurrency_edit_test.sql postgres
-- then verify the database state (see run_tests.ps1):
--   exactly 1 ACTIVE allocation for installment 6.

-- Bind this session to the seeded admin so require_admin's auth.uid() check
-- passes (Stage 3.5 audit #1).
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);

\if :client_id = 0
SELECT public.edit_payment(
  (SELECT p.id FROM public.payments p
    JOIN public.bmr_accounts b ON b.id = p.bmr_id
   WHERE b.bmr_number = '100' AND p.notes = 'fake cheque'),
  5600.00, CURRENT_DATE, 'CASH',
  jsonb_build_array(
    jsonb_build_object('type', 'INSTALLMENT', 'target_id',
      (SELECT i.id FROM public.installments i
        JOIN public.bmr_accounts b ON b.id = i.bmr_id
       WHERE b.bmr_number = '100' AND i.installment_no = 6),
      'amount', 2800.00, 'bmr_property_id', NULL),
    jsonb_build_object('type', 'INSTALLMENT', 'target_id',
      (SELECT i.id FROM public.installments i
        JOIN public.bmr_accounts b ON b.id = i.bmr_id
       WHERE b.bmr_number = '100' AND i.installment_no = 7),
      'amount', 2800.00, 'bmr_property_id', NULL)
  ),
  '00000000-0000-0000-0000-000000000001'
);
\else
SELECT public.record_payment(
  (SELECT id FROM public.bmr_accounts WHERE bmr_number = '100'),
  2800.00, CURRENT_DATE, 'CASH',
  jsonb_build_array(
    jsonb_build_object('type', 'INSTALLMENT', 'target_id',
      (SELECT i.id FROM public.installments i
        JOIN public.bmr_accounts b ON b.id = i.bmr_id
       WHERE b.bmr_number = '100' AND i.installment_no = 6),
      'amount', 2800.00, 'bmr_property_id', NULL)
  ),
  '00000000-0000-0000-0000-000000000001',
  p_notes => 'edit-concurrency test'
);
\endif