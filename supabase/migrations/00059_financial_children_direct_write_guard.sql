-- 00059: F-C — close direct authenticated writes to the financial child
-- tables `installments`, `development_charges` and `registration_charges`.
--
-- PROBLEM (F-C audit, proved against the live codebase):
--   Migration 00016 granted `authenticated` the generic Supabase-pattern
--   SELECT/INSERT/UPDATE/DELETE on every base table including
--   public.installments and public.development_charges, and 00036 line 59
--   granted the same on public.registration_charges. Their RLS policies
--   (installments_*_own / development_charges_*_own from 00022,
--   registration_charges_*_own from 00036) only check BMR OWNERSHIP — they
--   never check the actor's role or the financial rules. So every
--   authenticated user who owned a BMR could bypass the intended SECURITY
--   DEFINER financial RPCs entirely and, with plain SQL / PostgREST:
--     * insert fabricated installment schedule rows / charges,
--     * flip installment and charge statuses outside the controlled
--       correction / cancellation / void workflows,
--     * hand-edit paid_amount caches (still caught by the 00011 cache
--       verification triggers, but only per-row and post-hoc),
--     * delete rows the application never deletes (installments and
--       development_charges were already trigger-protected; registration
--       charges had no physical no-delete guard),
--   bypassing require_admin, owns_bmr, the ACTIVE-BMR status freezes
--   (F-B: 00042/00045/00058), the schedule-regeneration consistency rules
--   and the audit requirement enforced only inside the RPCs.
--   00058's own header defers exactly this boundary to F-C.
--
-- WRITE-PATH INVENTORY (verified, not assumed — every legitimate writer):
--   installments          : create_bmr / generate_installments (00012),
--                           edit_installment_schedule (00037 -> 00045),
--                           correct_bmr_financials (00039 -> 00045),
--                           cancel_bmr (00012 -> 00036 -> 00057),
--                           rebuild_bmr_caches (00036), and paid_amount
--                           maintenance through the 00011
--                           sync_allocation_caches /
--                           verify_installment_cache triggers driven by
--                           record_payment / edit_payment / cancel_payment /
--                           bounce_cheque / refund_payment / cancel_refund /
--                           apply_allocation_plan / early_settlement.
--   development_charges   : create_development_charge (00058),
--                           edit_development_charge (00037 -> 00045),
--                           correct_bmr_financials, cancel_bmr,
--                           rebuild_bmr_caches, the 00011 allocation-cache
--                           triggers (same payment/refund/settlement RPCs).
--   registration_charges  : create_registration_charge /
--                           edit_registration_charge /
--                           void_registration_charge (00036 -> 00045 -> 00058),
--                           rebuild_bmr_caches, the 00036
--                           registration_charges_guard /
--                           sync_allocation_caches triggers, and refund
--                           interactions through refund_payment /
--                           cancel_refund (allocation ledger only).
--   Every one of these writers is a SECURITY DEFINER function owned by the
--   table owner (postgres) with search_path = public. SECURITY DEFINER
--   executes with the OWNER's privileges, and the owner bypasses RLS on its
--   own tables (RLS is enabled but not FORCEd), so the revoked
--   `authenticated` privileges and the dropped write policies are irrelevant
--   inside them. The application never writes these tables directly:
--
-- FIX (the established 00044 + 00048 direct-write-closure architecture):
--   1. Revoke INSERT/UPDATE/DELETE on the three tables from `authenticated`.
--      SELECT stays granted: every read in the application is a plain
--      RLS-filtered SELECT (installments / dev-charges / reg-charges
--      repositories, financial pages, PDF sections).
--   2. Drop the now-dead per-table RLS write policies (the 00048 precedent
--      for payments): installments_insert_own / installments_update_own /
--      installments_delete_own, development_charges_insert_own /
--      development_charges_update_own / development_charges_delete_own,
--      registration_charges_insert_own / registration_charges_update_own /
--      registration_charges_delete_own. With any grant present, INSERT /
--      UPDATE / DELETE then fail RLS because no permissive write policy
--      exists — the boundary no longer depends on the grant state alone.
--
-- WHY THIS IS SAFE (verified, not assumed):
--   * All sanctioned RPC paths keep working (regression-proofed by
--     bmr_test, bmr_cancel_test, payment_test, payment_edit_test,
--     payment_cancel_test, payment_bounce_test, refund_test,
--     reg_charge_refund_test, settlement_test, completed_bmr_guard_test,
--     completed_bmr_financial_freeze_test and the new
--     financial_children_direct_write_guard_test).
--   * postgres / service_role / the table owner keep every privilege and RLS
--     bypass: migrations, the SQL-editor channel, seed fixtures and
--     service-role backends are unaffected (this migration revokes from
--     `authenticated` and drops only the nine dead write policies).
--   * The SELECT policies (installments_select_own,
--     development_charges_select_own, registration_charges_select_own) and
--     the ownership-scoped read behavior are untouched. RLS stays enabled
--     and NOT forced.
--   * The 00011 / 00036 guard + cache-verification + no-delete triggers
--     remain as defense-in-depth for every role, including the owner.
--   * No ledger formula, allocation rule, payment/refund/settlement
--     calculation, financial status or discount semantic is touched — this
--     is a privilege/security-boundary change only.
--
-- MECHANISM (verified by financial_children_direct_write_guard_test.sql):
--   Direct authenticated INSERT/UPDATE/DELETE fail with SQLSTATE 42501
--   "permission denied for table installments / development_charges /
--   registration_charges" — a SQL privilege denial, evaluated BEFORE any RLS
--   policy or trigger. If the privilege is ever re-granted, they fail RLS
--   instead of succeeding.

revoke insert, update, delete on public.installments from authenticated;
revoke insert, update, delete on public.development_charges from authenticated;
revoke insert, update, delete on public.registration_charges from authenticated;

drop policy if exists installments_insert_own on public.installments;
drop policy if exists installments_update_own on public.installments;
drop policy if exists installments_delete_own on public.installments;

drop policy if exists development_charges_insert_own on public.development_charges;
drop policy if exists development_charges_update_own on public.development_charges;
drop policy if exists development_charges_delete_own on public.development_charges;

drop policy if exists registration_charges_insert_own on public.registration_charges;
drop policy if exists registration_charges_update_own on public.registration_charges;
drop policy if exists registration_charges_delete_own on public.registration_charges;

--   lib/repositories/installment.repository.ts,
--   lib/repositories/devCharge.repository.ts and
--   lib/repositories/registrationCharge.repository.ts use plain SELECTs plus
--   exactly the RPCs listed above.
