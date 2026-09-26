# Database Implementation Report (STAGE 3)

Scope: the Supabase/PostgreSQL foundation for the real-estate management system —
versioned migrations, BMR number sequence, financial-integrity functions and
triggers, audit trail, ownership history, document metadata, RLS, storage
structure, development seed, and database-level tests. No UI, API, or app
packages were built.

Validation environment: throwaway `postgres:15` Docker container with minimal
`auth`/`storage` shims (Supabase has these built-in). All migrations, seed and
tests apply cleanly there; `npx tsc --noEmit`, `npm run lint` and `npm run build`
all pass on the unchanged Next.js app.

## 1. Migration files (`supabase/migrations/`)

| File | Purpose |
|---|---|
| `00001_extensions.sql` | `pgcrypto` (crypt/gen_salt for the seed) |
| `00002_enums.sql` | 13 enum types (user_role … document_type_bmr) |
| `00003_sequences.sql` | `bmr_number_seq` START 100, NO MAXVALUE, 1 increment |
| `00004_profiles_and_customers.sql` | profiles, customers, nominees |
| `00005_projects_and_properties.sql` | projects, properties (plots) |
| `00006_bmr_accounts.sql` | bmr_accounts, bmr_properties, installments, development_charges |
| `00007_payments.sql` | payments, payment_allocations (REQ 9 multi-plot shape) |
| `00008_refunds.sql` | refunds, refund_allocations + circular FK on payment_allocations |
| `00009_ownership_and_documents.sql` | ownership_history, customer_documents, bmr_documents |
| `00010_audit_and_deleted_records.sql` | audit_logs, deleted_records |
| `00011_triggers.sql` | all guards, cache sync/verify, ownership, refund, audit, docs, no-delete |
| `00012_financial_functions.sql` | 14 financial functions + require_admin/write_audit + grants |
| `00013_rls.sql` | is_staff/is_admin, per-table policies |
| `00014_storage.sql` | storage buckets + storage.objects policies (defensive no-op without Supabase) |

## 2. Tables (18)

profiles, customers, nominees, projects, properties, bmr_accounts,
bmr_properties, installments, development_charges, payments,
payment_allocations, refunds, refund_allocations, ownership_history,
customer_documents, bmr_documents, audit_logs, deleted_records.

Key modeling decisions: `bmr_number` is an immutable unique integer from the
sequence (never the PK, never reused, consumed only by `create_bmr`); one shared
50-installment schedule per BMR (no per-plot schedules, no due dates); payments
are many-to-many onto targets via `payment_allocations` (one payment may cover
multiple purposes and multiple plots); financial rows are never physically
deleted (CANCELLED/BOUNCED/REVERSED instead); all money is `NUMERIC(14,2)`.

## 3. Functions & triggers

Functions (`00012`): `require_admin`, `write_audit`, `create_bmr`,
`generate_installments`, `link_plot_to_bmr`, `apply_allocation_plan`,
`record_payment`, `early_settlement`, `cancel_payment`, `bounce_cheque`,
`transfer_ownership`, `cancel_bmr`, `refund_payment`, `cancel_refund`,
`edit_payment`, `rebuild_bmr_caches`. Each money-moving function is one
transaction: lock `bmr_accounts` first, then targets; audit row written in the
same transaction; full rollback on violation. All are `SECURITY DEFINER`
(`set search_path = public`) and require an active ADMIN (`require_admin`).
`00013` adds `is_staff`/`is_admin` (also SECURITY DEFINER).

Triggers (`00011`): `set_updated_at` (all tables); immutability/terminal-state
guards on bmr_accounts/installments/development_charges/bmr_properties/
properties/payments/payment_allocations/ownership_history/refunds/
refund_allocations/documents; cache sync (`sync_allocation_caches`,
`sync_bmr_current_owner`) + cache verify triggers (reject hand-edited caches);
ownership overlap guard; refund allocation amount check + immediate reversal of
the payment allocation; DEFERRED constraint trigger `trg_refund_alloc_sum`
(Σ refund_allocations = refunds.amount); `audit_logs_immutable` (GUC
`app.bypass_audit_guard`); document versioning; block-DELETE on all financial
tables.

## 4. Constraints

- `bmr_number` UNIQUE (immutable, never reused); unique `(bmr_id, installment_no)`;
  unique `(bmr_id, property_id)`.
- Partial uniques: `uq_active_bp_property (property_id) WHERE status='ACTIVE'`,
  `uq_current_owner (bmr_id) WHERE valid_to IS NULL`,
  `uq_cust_doc_current` / `uq_bmr_doc_current`, `idx_customers_nid`/`idx_prop_project_plot`
  (live rows only). (`uq_active_installment_alloc` — one ACTIVE allocation per
  installment — was dropped by 00078: partial installments are completed by a
  later payment, and over-funding is prevented by the allocation cap.)
- CHECKs: positive amounts; `0 ≤ paid_amount ≤ amount` on installments (00077); booking
  received ≤ booking amount; dev-charge paid ≤ due; method-detail requirements
  (CHEQUE → number+bank; MOBILE_BANKING → provider+reference); refund sum deferred
  constraint; `chk_alloc_reversed_pointer`; cancelled_at/status coupling;
  `valid_to > valid_from`; document mime/size (≤ 5 MB).
- FK `ON DELETE RESTRICT` throughout (plus block-delete triggers for financial tables).

## 5. Indexes

All FKs, `bmr_number`, status filters, `(bmr_id, payment_date)`, a lower()
expression index over receipt/cheque/transaction-reference for search, and the
partial unique indexes listed above.

## 6. RLS policies (`00013`)

- profiles: self-read or staff-read; writes admin-only.
- Operational tables (customers, nominees, projects, properties, bmr_accounts,
  bmr_properties, installments, development_charges, payments,
  payment_allocations, refunds, refund_allocations, ownership_history,
  customer_documents, bmr_documents): staff SELECT, admin INSERT/UPDATE/DELETE
  (generated in a DO loop — no `USING (true)` anywhere).
- audit_logs: admin SELECT, staff INSERT (appends go through SECURITY DEFINER
  functions anyway; UPDATE/DELETE blocked by trigger).
- deleted_records: admin-only.

## 7. Storage structure (`00014`)

Buckets `customer-documents` and `bmr-documents` (private, 5 MB limit,
`image/jpeg|image/png|application/pdf`), created only if `storage.buckets`
exists. `storage.objects` policies: staff read, admin write. PostgreSQL stores
metadata only; binaries live in Storage and are served via signed URLs.

## 8. Test results

`supabase/tests/` — `00_harness.sql` (plain-PG shims), `integrity_test.sql`
(35 test groups / 40 assertions, single transaction that ROLLS BACK),
`security_rls_test.sql` (11 RLS/role assertions over downgraded roles),
`concurrency_test.sql` (pgbench: 2 clients race on the same installment),
`run_tests.ps1` (orchestrates Docker postgres:15).

```
INTEGRITY TESTS: PASS  (40/40: BMR sequence 100+ no-max; duplicate BMR/plot/
  installment; one ACTIVE plot link; 50 installments; payment allocation;
  multi-purpose + multi-plot payments; over-allocation; double-funding;
  cheque bounce; payment edit w/ audit of old value; refund + deferred sum
  invariant; over-refund; ownership transfer; BMR cancel + reactivation block;
  audit written + immutable; partial-unique backstops; storage buckets; atomic
  create_bmr; whole-allocation refunds; refund/edit/cancel_refund guards;
  BMR/property/refund consistency; allocation-total guard; ledger view; actor
  spoofing; write_audit binding)
SECURITY RLS TESTS: PASS  (11/11 — see section 9)
CONCURRENCY TEST: PASS (exactly 1 ACTIVE allocation + 1 payment after 2 racing sessions)
ALL DATABASE TESTS PASSED.
npx tsc --noEmit: PASS     npm run lint: PASS     npm run build: PASS
```

Bugs found and fixed during validation: `development_charges_guard` broke INSERTs
(guard now UPDATE-only); `text || … || jsonb ->> …` precedence bug in
`edit_payment`'s audit summary; `sync_bmr_current_owner` picked a just-closed
ownership period during a transfer (now filters `valid_to IS NULL` and skips the
cache update when there is no current owner); `audit_logs_immutable` never fired
because `current_setting(..., true)` returns NULL when unset.

## 9. STAGE 3.5 FIXES (independent audit)

The 15 audit findings were addressed across migrations, seed, and tests. No
business rules were changed and no app/UI work was done.

| # | Audit finding | Fix |
|---|---|---|
| 1 | `require_admin` did not bind to `auth.uid()` | Now returns uuid, rejects a caller-supplied actor that differs from `auth.uid()`; new `assert_active_admin(actor)` helper (`00012`) |
| 2 | Security-definer helpers `is_staff`/`is_admin` executable by `PUBLIC` | `REVOKE EXECUTE FROM PUBLIC`, granted to `authenticated` only (`00013`); verified via RLS role tests |
| 3 | Refunds could split one allocation (partial-refund accounting bug) | Refunds cover whole ACTIVE allocations only; the selected allocations must sum exactly to the refund amount (`00012`) |
| 4 | `refundable` mis-counted refunded allocations | `refundable = Σ ACTIVE allocations of the payment`; refunded allocations are REVERSED and drop out (`00012`) |
| 5 | `edit_payment` during an active refund corrupted accounting | Blocked when the payment has ACTIVE refunds (`00012`) |
| 6 | `cancel_refund` could restore a non-active payment | Blocked when the payment is not ACTIVE (`00012`) |
| 7 | `create_bmr` was not atomic (installments generated separately) | `create_bmr` now atomically creates BMR + 50 installments + owner + audit; seed no longer calls `generate_installments` (`00012`, `seed.sql`) |
| 8 | No payment↔allocation BMR-consistency invariant | New `payment_allocations_consistency` trigger (`00011`) |
| 9 | No refund/refund-allocation BMR-consistency invariant | New `refunds_consistency` + `refund_allocations_consistency` triggers (`00011`) |
| 10 | `bmr_properties.property.project_id` could diverge from `bmr_accounts.project_id` | New `bmr_properties_project_consistency` trigger (`00011`) |
| 11 | Σ ACTIVE allocations could exceed `payments.amount` | New `payment_allocations_total_guard` constraint trigger (`00011`) |
| 12 | ACTIVE allocations allowed under non-ACTIVE payments | Same trigger now requires the payment to be ACTIVE for new ACTIVE allocations (`00011`) |
| 13 | No canonical ledger view | New `00015_ledger_view.sql`: `v_bmr_ledger` (`security_invoker`, `remaining = total_payable − total_paid`, cancelled terms excluded), `v_payment_refunds`, `v_bmr_refunds` |
| 14 | RLS policies were unverified end-to-end | New `security_rls_test.sql`: anon / no-profile / STAFF / ADMIN scenarios over downgraded roles (results below) |
| 15 | Actor spoofing via `write_audit`/GUC not covered | `write_audit` binds to `auth.uid()`; spoofing and binding tests added (`integrity_test.sql` tests 33–34) |

New tests: integrity tests 20–35 (atomic `create_bmr`; partial refund reverses
whole allocations; refund covers whole allocations only; multiple refunds stay
correct; `edit_payment`/`cancel_refund` guards; BMR/property/refund consistency;
allocation-total guard; ledger view + cancelled-BMR zero balance; actor
spoofing; `write_audit` binding; deferred refund-sum invariant). Seed and all
tests now bind the actor via `set_config('request.jwt.claim.sub', …)` so
`auth.uid()` is authoritative.

Test runner changes (`run_tests.ps1`): runs `security_rls_test.sql` in addition
to the integrity and concurrency suites, and gates overall success on all three.

```
INTEGRITY TESTS:  PASS (40/40, 35 groups)
SECURITY RLS:     PASS (11/11: anon read/write blocked; no-profile read
                   blocked; STAFF reads ops not audit_logs, direct writes and
                   financial fns blocked; ADMIN reads ops + audit_logs, writes,
                   executes record_payment bound to auth.uid(); RLS on 15 tables)
CONCURRENCY TEST: PASS (2 racing sessions on installment 5 → exactly 1 ACTIVE
                   allocation + 1 payment; the losing race is rejected by the
                   double-funding guard, which is the intended behavior)
ALL DATABASE TESTS PASSED.
npx tsc --noEmit: PASS     npm run lint: PASS
```

The pgbench line "number of transactions actually processed: 1/2" is expected:
one of the two racing sessions loses the race and is rejected by the
`apply_allocation_plan` double-funding guard.

## 10. Unresolved issues

Deferred client decisions (schema accommodates them without destructive changes;
implemented with explicit sentinel behavior where noted):

1. Booking-money adjustment mechanics (partial refunds vs. re-terms) — out of scope; refund_payment covers the money path.
2. Booking-money term: per-plot vs. BMR-wide — modeled per-plot (`bmr_properties.booking_money_amount`).
3. Post-cancellation property status — `cancel_bmr` deliberately leaves `properties.status` untouched (REQ 11) pending client confirmation.
4. Receipt numbering scheme — `receipt_number` is free text.
5. Bounced-refund handling — `cancel_refund` exists; exact workflow pending.
6. Allocation-suggestion UX for the UI — out of scope (functions take an explicit admin plan).

## 11. Assumptions

- One shared 50-installment schedule per BMR across all of its plots; no due dates (client pays on demand).
- Installments may be partially funded: a payment funds each installment's remaining balance (amount − paid_amount) in schedule order, and a later payment completes it (client-confirmed change of the earlier all-or-nothing rule; 00034, 00077).
  A settlement **discount** is the one exception: the early-settlement absorber (00056) reserves discounts for registration charges, development charges and booking money and never reduces an INSTALLMENT entry, so an oversized discount is still rejected — and since 00079 that rejection message states this rule instead of the obsolete "installments cannot be partially funded" claim (the behaviour is unchanged; only the wording was corrected).
- A BMR's financials are project-scoped; cross-project movement requires a new BMR.
- Ownership is a period history; the current owner cache (`bmr_accounts.customer_id`) is always consistent with `ownership_history`.
- The acting staff profile must be an active ADMIN for every financial function; the API layer will supply the actor id from the session.
- Documents are JPG/PNG/PDF ≤ 5 MB, metadata-only, versioned (a replacement is a new row; old files are never overwritten/deleted).
- Financial history is never deleted; CANCELLED/BOUNCED/REVERSED rows are the only "removals"; `deleted_records` is for non-financial soft deletes with a 90-day purge window.
- The service-role key is never used in the repo; access is RLS-gated with signed URLs.
- Seed data is clearly fake (`*-fake@…`, `*-dev.test`, "Fake" project/bank) and safe to delete; it is guarded so it only seeds on a fresh database.
