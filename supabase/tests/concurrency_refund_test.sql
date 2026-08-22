-- concurrency_refund_test.sql — pgbench script (REQ 16 / CASE 13: refund_payment
-- concurrency safety).
--
-- Both clients try to refund the SAME ACTIVE allocation of the seeded cheque
-- payment (2800, funds installment 4). refund_payment locks the payment row
-- first, so exactly one refund wins; the loser must see the allocation already
-- REVERSED and fail. Invariant: exactly 1 ACTIVE refund + 1 ACTIVE
-- refund_allocations line.
--
-- Run with:
--   pgbench -n -c 2 -j 2 -t 1 -f concurrency_refund_test.sql postgres
-- then verify the database state (see run_tests.ps1).

-- Bind this session to the seeded admin so require_admin's auth.uid() check
-- passes.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);

\if :client_id = 0
SELECT public.refund_payment(
  (SELECT bmr_id FROM public.payments WHERE notes = 'fake cheque'),
  (SELECT id FROM public.payments WHERE notes = 'fake cheque'),
  2800.00, CURRENT_DATE, 'CASH', 'concurrency refund test',
  '00000000-0000-0000-0000-000000000001',
  ARRAY[(SELECT id FROM public.payment_allocations
          WHERE payment_id = (SELECT id FROM public.payments WHERE notes = 'fake cheque')
            AND status = 'ACTIVE' LIMIT 1)],
  '00000000-0000-0000-0000-000000000001'
);
\else
SELECT public.refund_payment(
  (SELECT bmr_id FROM public.payments WHERE notes = 'fake cheque'),
  (SELECT id FROM public.payments WHERE notes = 'fake cheque'),
  2800.00, CURRENT_DATE, 'CASH', 'concurrency refund test',
  '00000000-0000-0000-0000-000000000001',
  ARRAY[(SELECT id FROM public.payment_allocations
          WHERE payment_id = (SELECT id FROM public.payments WHERE notes = 'fake cheque')
            AND status = 'ACTIVE' LIMIT 1)],
  '00000000-0000-0000-0000-000000000001'
);
\endif