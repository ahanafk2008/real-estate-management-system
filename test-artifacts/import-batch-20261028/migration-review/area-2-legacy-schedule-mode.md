# Area 2 — `LEGACY_PENDING` header mode and `schedule_source`

Decision (g), APPROVED (with review-before-apply). Draft: `drafts/00083_legacy_schedule_mode.sql` · Rollback: `drafts/rollback/00083_rollback.sql` · Tests: `drafts/tests/00083_legacy_schedule_test.sql`

## 1. Current schema and behavior — (A) implemented evidence

| Fact | Reference |
|---|---|
| `installment_count int not null default 50 check (between 1 and 50)`; `installment_amount numeric(14,2) not null check (> 0)` | `supabase/migrations/00006_bmr_accounts.sql:13-14` |
| No "header without schedule" path: `create_bmr` always inserts `installment_count = 50` and 50 `installments` rows | `00070_company_staff_normal_operations.sql:690-700` |
| `generate_installments` reads the BMR's fixed amount/count and refuses if a schedule exists | `00070:723-761` |
| `v_bmr_ledger.installments_payable = coalesce(sum(i.amount) over non-cancelled installments, 0) + adjustment delta` — a BMR with **zero** installment rows yields `0`, not NULL; `total_payable`/`remaining`/`total_paid` are all `coalesce`-wrapped the same way | `00039_financial_corrections.sql:460-464,480-525` |
| `bmr_accounts_guard()` protects `bmr_number`, `generated_at`, `installment_count`, `installment_amount`, `owner_id` | `00070:313-321` |
| The 00055 land-registration full-payment guard reads `v_bmr_ledger.remaining` (not `properties.price`, not installment_count) | `00055_land_registration_full_payment_guard.sql:72` |
| No `schedule_source` column exists anywhere | searched all migrations |

Consequence: the schema cannot express "header staged, schedule not yet imported" without pretending the account has a 50 × X schedule — which would invent money.

## 2. Proposed behavior

- New column `bmr_accounts.schedule_source text not null default 'GENERATED'`, check `in ('GENERATED','LEGACY_PENDING','LEGACY_IMPORTED')`. Existing rows get `'GENERATED'` — their terms, 50 rows, and every financial behavior are untouched.
- `installment_count`/`installment_amount` become nullable. New CHECK `bmr_schedule_terms`:
  - `GENERATED` ⇒ both `NOT NULL` and `amount > 0` (exactly today's rule);
  - `LEGACY_PENDING`/`LEGACY_IMPORTED` ⇒ both must be **NULL**.
  - **Review note:** the plan sketch (`legacy-schedule-plan.md` §3.1) did not enforce NULL terms for legacy rows; the draft enforces it because the plan's stated intent is "pending rows have null terms" and a half-set term would be ambiguous. This tightening is called out for your confirmation.
- New RPC `create_legacy_bmr_header(p_customer_id, p_project_id, p_bmr_number, p_bmr_date, p_actor_id)` — exact printed number (area-1 validation), `schedule_source='LEGACY_PENDING'`, null terms, **no** installment rows, `generated_at` = source BMR date (faithful "Opened" date) or `now()` if none, ownership history + `write_audit` row. Authorization: same `require_company_member` wall as `create_bmr` (plan §3.2); the batch-apply pathway is separately ADMIN-gated (area 4). **Review question:** raise the direct RPC to `require_admin()` as well?
- Workflow guards (all rejections, never inventions):
  - `generate_installments` — rejects `schedule_source <> 'GENERATED'`.
  - `correct_bmr_financials` — rejects `LEGACY_PENDING` (nothing to correct; must not synthesize).
  - `edit_installment_schedule`, early settlement — reject `LEGACY_PENDING`.
  - `create_land_registration` — rejects `LEGACY_PENDING` (a full-payment concept cannot exist while the schedule is unimported).
  - **Payments against a pending header — open decision (plan §9):** the draft blocks `record_payment` allocation to `LEGACY_PENDING` headers entirely (safest; nothing can be mis-recorded as received). Alternative: allow booking/dev/registration allocations. Your call before apply.
  - `cancel_bmr` — allowed (zero installments void cleanly); `link_plot_to_bmr` — allowed (booking terms are independent of the schedule).
  - `bmr_accounts_guard` — `schedule_source` added to the protected set; the only transition ever allowed is `LEGACY_PENDING → LEGACY_IMPORTED` and only from trusted infra (a future dedicated reviewed RPC; there is no such RPC in this phase).
- `v_bmr_ledger` + `schedule_source` column, all calculations unchanged. For pending headers: `installments_payable = 0`, `total_payable` = booking/dev/registration terms only, `remaining` = those terms minus paid (which is 0 until a payment could exist). The view exposes the marker so the UI must label totals "incomplete — schedule pending" instead of presenting a final balance.
- UI/PDF/export (specified, not yet written — C): "Legacy schedule pending" pill on BMR detail; installments tab shows the staged-row count with no "Generate" action; financial tab separates official terms from the unverified staged panel; PDFs print "Schedule: pending historical import"; exports add `schedule_source` and blank terms for pending rows — never `0` presented as a schedule.

## 3. Exact affected objects

- **Migration 00083:** column add, two `DROP NOT NULL`, new CHECK, `v_bmr_ledger` drop/recreate (third recreation in the series — by design, keeps each migration self-contained; full body from `00039:434-562` + `schedule_source`), new RPC + grants, guard/RPC redefinitions listed above (bodies regenerated from latest definitions at apply time, same mechanical-rewrite protocol as area 1).
- **Constraints:** `bmr_schedule_terms` CHECK (validated against all rows at apply — all existing rows are `GENERATED` with both terms set, so validation cannot fail).
- **RLS:** no policy change — pending headers are ordinary `bmr_accounts` rows under the existing owner/company policies (`00068`).
- **Views:** `v_bmr_ledger` gains a column; `v_installments_with_payment_state` / `v_development_charges_with_payment_state` need **no** change (they join installments/charges, which simply have no rows for pending headers).
- **Application files (later, after G1):** BMR header/detail, installments tab empty state, financial tab panel, PDF/exports, notification producers — full list mirrors plan §3.3/§4.2.

## 4. Dependency and existing-data analysis

- All existing rows: `schedule_source = 'GENERATED'` (default backfill), terms unchanged, guard behavior unchanged. Your workspace has 0 BMR rows; the Docker seed's generated BMRs keep passing `bmr_schedule_terms` by construction.
- Financial compatibility verified by reading: every `v_bmr_ledger` aggregate is `coalesce(..., 0)` + adjustment lateral sum, so a zero-installment BMR produces `0`s, never NULLs (00039:445-546). `total_paid = 0`, `remaining = total_payable` (booking terms only).
- The 00055 guard remains correct: it reads `remaining`; pending headers are rejected from land registration anyway before it can matter.
- Interplay with area 1: pending headers carry text numbers (`315/1908`, `155/1912`, `1929`); per-owner key uniqueness applies to them identically.

## 5. Ordering and rollback

Position: second (needs text `bmr_number`). Full script: `drafts/rollback/00083_rollback.sql`.

- **Safe window:** before any `LEGACY_PENDING` header exists — drop the RPC, drop the new CHECK and column, restore `NOT NULL` on both term columns, restore `generate_installments`/`correct_bmr_financials`/guard to their pre-migration definitions, recreate `v_bmr_ledger` without the marker. Fully reversible.
- **Point of no return:** after legacy headers exist, restoring `NOT NULL` on the term columns is **impossible without inventing terms** (rejected). Recovery = pre-migration backup restore, or keep the schema and revert only application changes. Legacy headers are intentionally incomplete; that is the documented design, not damage.

## 6. Regression tests

Draft suite `drafts/tests/00083_legacy_schedule_test.sql` (14 assertions): existing BMRs keep `GENERATED` + 50 rows + terms; legacy header RPC creates null terms, no installment rows, faithful `generated_at`, audit row, ownership history; `generate_installments` / `correct_bmr_financials` / `create_land_registration` / `record_payment` all reject pending headers (per the open-decision default); `link_plot_to_bmr` and `cancel_bmr` succeed on pending headers; `v_bmr_ledger` exposes `schedule_source`, `installments_payable = 0`, booking-only `total_payable` for pending, and unchanged numbers for a GENERATED control BMR; guard rejects `schedule_source` mutation and cross-scope access is still denied by RLS. Existing suites (`bmr_test.sql`, `bmr_cancel_test.sql`, `settlement_test.sql`, `company_staff_normal_operations_test.sql`, `completed_bmr_financial_freeze_test.sql`) must pass unchanged.

## 7. Evidence classification

- **(A) Verified:** current constraints and RPC bodies (00006, 00070:652-761); ledger `coalesce` behavior (00039:445-546); guard protected set (00070:306-337); absence of any `schedule_source`.
- **(B) Automated results:** none yet — draft suite never executed; existing suite not re-run this session (per README §5).
- **(C) Untested assumptions:** (1) the tightened NULL-terms CHECK matches your intent — **explicit review point**; (2) full payment-block on pending headers vs booking-only allocations — **open decision**; (3) `create_legacy_bmr_header` under `require_company_member` vs `require_admin` — **open decision**; (4) all RPC redefinitions compile identically until the apply-time generation + Docker run; (5) that no UI surface crashes on null terms — verified by reading only (`FinancialSummary`/`Money` handle null), browser-verified later.
