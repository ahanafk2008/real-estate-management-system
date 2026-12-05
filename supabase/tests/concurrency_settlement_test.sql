-- concurrency_settlement_test.sql — pgbench script: two sessions try to settle
-- the SAME active BMR 101 at once. early_settlement locks the BMR row first
-- (record_payment also locks it), so exactly one settlement commits; the loser
-- re-reads the BMR after the winner commits, finds the remaining balance is 0
-- and fails. Invariant: exactly one settlement payment for BMR 101, its plot
-- SOLD.
--
-- Run with:
--   pgbench -n -c 2 -j 2 -t 1 -f concurrency_settlement_test.sql postgres
-- then verify the database state (see run_tests.ps1).

-- Bind this session to the seeded admin so require_admin's auth.uid() check
-- passes.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);

\if :client_id = 0
SELECT public.early_settlement(
  (SELECT id FROM public.bmr_accounts WHERE bmr_number = '101'),
  (SELECT
     (SELECT coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0)
        FROM public.bmr_properties bp
       WHERE bp.bmr_id = b.id AND bp.status = 'ACTIVE'
         AND bp.booking_money_received < bp.booking_money_amount)
     + (SELECT coalesce(sum(i.amount), 0) FROM public.installments i
         WHERE i.bmr_id = b.id AND i.status = 'ACTIVE' AND i.paid_amount = 0)
     + (SELECT coalesce(sum(d.amount_due - d.paid_amount), 0) FROM public.development_charges d
         WHERE d.bmr_id = b.id AND d.status = 'ACTIVE' AND d.paid_amount < d.amount_due)
     FROM public.bmr_accounts b WHERE b.bmr_number = '101'),
  CURRENT_DATE, 'CASH',
  '00000000-0000-0000-0000-000000000001',
  p_notes => 'settlement concurrency test'
);
\else
SELECT public.early_settlement(
  (SELECT id FROM public.bmr_accounts WHERE bmr_number = '101'),
  (SELECT
     (SELECT coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0)
        FROM public.bmr_properties bp
       WHERE bp.bmr_id = b.id AND bp.status = 'ACTIVE'
         AND bp.booking_money_received < bp.booking_money_amount)
     + (SELECT coalesce(sum(i.amount), 0) FROM public.installments i
         WHERE i.bmr_id = b.id AND i.status = 'ACTIVE' AND i.paid_amount = 0)
     + (SELECT coalesce(sum(d.amount_due - d.paid_amount), 0) FROM public.development_charges d
         WHERE d.bmr_id = b.id AND d.status = 'ACTIVE' AND d.paid_amount < d.amount_due)
     FROM public.bmr_accounts b WHERE b.bmr_number = '101'),
  CURRENT_DATE, 'CASH',
  '00000000-0000-0000-0000-000000000001',
  p_notes => 'settlement concurrency test'
);
\endif