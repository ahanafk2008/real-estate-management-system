# Regression matrix — migration review package `import-batch-20261028`

**Statuses: PASS / FAIL / BLOCKED / NEEDS MANUAL REVIEW / NOT TESTED.**

**Execution status (2026-11-02 review; UI addendum 2026-11-07; local apply 2026-11-07):** the full G1 harness was executed against throwaway `postgres:15` databases built from the complete chain `00001`–`00081` plus `00082`–`00086`. **57/57 checks PASS, 0 FAIL** (`g1-results.csv`). The local development database was at `00079` during the pre-approval review; migrations `00080`–`00086` were subsequently approved and applied locally, and the full harness reran **57/57 PASS, 0 FAIL** post-apply. Final execution evidence is in `execution/G1-FINAL-EXECUTION-REPORT.md`. Authenticated EN/BN smoke checks and disposable write tests completed; remaining UI gaps are listed in section 8.

**G1 follow-up addendum (2026-11-08/09):** the NULL-price link-plot picker and the `LEGACY_PENDING` payment-block wording were fixed and verified. The picker now uses the shared `formatTaka` path for EN/BN placeholders while genuine zero remains `৳0`; the payment wizard now explains that the historical schedule is pending and that the outstanding balance is not confirmed as zero. Results: **10/10 unit, 24/24 authenticated EN/BN browser, 47/47 allocation UX**, 0 console errors, plus static gates. See `execution/g1-followup-20261108/G1-FOLLOWUP-REPORT.md`. The two UI gaps recorded in B8/C6 and section 8 are resolved; other gaps remain.

Evidence: `G1-REPORT.md`, `g1-results.csv`, `g1-run.log`, `g1-logs/`.

## 1. Existing-workflow regressions

| # | Workflow / suite | Covered area | Status | Evidence |
|---|---|---|---|---|
| R1 | Full suite set (35 standalone suites + 7 concurrency races) | all | **PASS** | `run_g1_review.ps1`; 42/42 schema+concurrency checks PASS |
| R2 | `integrity_test.sql`, `payment_test.sql`, `payment_edit/cancel/bounce_test.sql` | 1, 2 | **PASS** | G1 CSV, all PASS |
| R3 | `bmr_test.sql`, `bmr_cancel_test.sql`, `concurrency_bmr*_test.sql` | 1, 2 | **PASS** | G1 CSV, all PASS |
| R4 | `settlement_test.sql`, `land_registration_test.sql`, `reg_charge_refund_test.sql`, `refund_test.sql` | 2 | **PASS** | G1 CSV, all PASS |
| R5 | `security_rls_test.sql`, `company_isolation_test.sql`, `personal_erp_isolation_test.sql`, `profiles_privacy_test.sql` | 1–5 | **PASS** | G1 CSV, all PASS |
| R6 | `personal_erp_bmr_numbering_test.sql` | 1 | **PASS** | G1 CSV; per-owner numbering preserved with text |
| R7 | `company_staff_normal_operations_test.sql`, `completed_bmr_guard_test.sql`, `completed_bmr_financial_freeze_test.sql` | 2 | **PASS** | G1 CSV, all PASS. Staff fixtures were updated for 00075 signup auto-provisioning (test-only; no migration behavior changed) |
| R8 | `tsc --noEmit` + `next build` | 1–3 | **PASS** | `tsc` exit `0`; production build clean after the property-detail localization fix (Next.js 16.3.1, 9/9 static pages) |
| R9 | `lib/supabase/types.ts` matches post-00082/83/84 schema; no `bmr_number: number` | 1–3 | **PASS (static)** | No `bmr_number: number` / `bmrNumber: number` matches; runtime schema confirmation occurs after local apply |

## 2. New behavior — area 1 (`bmr_number` text)

| # | Assertion | Status | Evidence |
|---|---|---|---|
| A1 | Existing numeric values become text unchanged; ids/owners/relationships preserved | **PASS (throwaway + local apply)** | 00082 suite test 0 asserts seeded `100`/`101` remain exact text. Local post-apply check: `bmr_md5` and `props_md5` unchanged, 56 rows still `GENERATED`; `execution/05-post-apply-verification.txt` |
| A2 | Manual `315/1908`, `0042` stored exactly; keys correct | **PASS** | 00082 tests 3, 4 |
| A3 | `315 / 1908` conflicts with `315/1908`; exact duplicate conflicts same owner; allowed cross-owner | **PASS** | 00082 tests 5, 6 |
| A4 | Auto numbering skips owner-used keys; 4-arg `create_bmr` still works; 4-arg overload removed | **PASS** | 00082 tests 1, 7, 11 |
| A5 | Guard still rejects `bmr_number` mutation | **PASS** | 00082 test 8 |
| A6 | Three views return text, calculations unchanged | **PASS** | 00082 tests 9–11 |
| A7 | Search: exact/partial/`BMR 101`/Bengali-digit behavior | **PASS** | Authenticated `/search`: `q=00102` returns only `00102`; `q=102` returns `102` plus a plot match, not `00102`; `BMR 00102` resolves exactly. Leading zeros are significant |
| A8 | Create-wizard optional field: blank = auto, conflict shows error, value never rewritten | **PASS** | RPC behavior covered by 00082 tests 1, 3, 5, 6; authenticated wizard produced manual `00102` and auto `102` exactly as entered/derived |

## 3. New behavior — area 2 (`LEGACY_PENDING`)

| # | Assertion | Status | Evidence |
|---|---|---|---|
| B1 | Existing BMRs: `GENERATED`, terms + 50 rows unchanged | **PASS** | 00083 test 1 |
| B2 | Legacy header: exact number, null terms, no installment rows, faithful `generated_at`, audit + ownership history | **PASS** | 00083 tests 2, 2b, 3 |
| B3 | `generate_installments` rejects pending; works on control | **PASS** | 00083 tests 5, 5b |
| B4 | `link_plot_to_bmr` + booking terms on pending header; property BOOKED | **PASS** | 00083 test 6 (booking link) |
| B5 | Ledger: `schedule_source` exposed; pending = booking-only payable, 0 paid; control unchanged | **PASS** | 00083 tests 7, 7b |
| B6 | Guard protects `schedule_source`; LEGACY→IMPORTED only via the ADMIN-only security-definer promotion path | **PASS** | 00083 tests 10, 10b |
| B7 | Term constraint: legacy cannot carry terms; GENERATED cannot be null | **PASS** | 00083 tests 11a–c |
| B8 | **R2 confirmed:** all allocations blocked on pending headers; historical rows staged; UI shows pending | **PASS** | `record_payment` refusal test 8a; `payment_allocations_legacy_guard` BEFORE INSERT OR UPDATE covers every allocation type; direct BOOKING insert refused (test 9). Authenticated UI: payment wizard disables Continue and shows the pending-schedule explanation; the old “no outstanding balance” wording was removed in the 2026-11-08 follow-up (EN/BN browser 24/24) |
| B9 | **R1 confirmed:** NULL terms enforced by DB; transition validates terms/schedule | **PASS** | `bmr_schedule_terms` CHECK (tests 11a–c); `promote_legacy_bmr_schedule` refuses zero schedule rows (test 12) |
| B10 | UI: pending pill, no generate button, PDF/export labels (EN + বাংলা) | **PASS (EN) / GAP (BN)** | EN shows `Schedule pending`, no bogus `0 × ৳0`; BN currently shows the English label — recorded as a localization gap. BMR detail surfaces remain English-only |

## 4. New behavior — area 3 (`price` nullable)

| # | Assertion | Status | Evidence |
|---|---|---|---|
| C1 | Omitted price → NULL (no default 0); confirmed 0 stays expressible | **PASS** | 00084 tests 1, 2 |
| C2 | Priced inserts unchanged; negative still rejected | **PASS** | 00084 tests 3, 4 |
| C3 | 00047 column grant surface unchanged | **PASS** | 00084 test 5 |
| C4 | RLS owner scoping unchanged | **PASS** | 00084 test 6 |
| C5 | No view exposes `price`; nothing computes on it | **PASS** | 00084 test 7; SQL surface reviewed |
| C6 | UI: “Price not stated”/Bengali equivalent across pages/exports; `formatTaka(null)` fixed | **PASS (picker gap resolved 2026-11-08)** | `formatTaka`: null/undefined/NaN → `Price not stated`; `0` → `৳0`; Bengali → `মূল্য উল্লেখ করা হয়নি`. Authenticated EN/BN list, detail, and link-plot picker render the correct placeholder; `G1-ZERO-PRICE` shows `৳0`. Follow-up browser suite: 24/24 PASS, 0 console errors. Property detail is otherwise mostly English-only (documented localization gap) |

## 5. New behavior — area 4 (staging)

| # | Assertion | Status | Evidence |
|---|---|---|---|
| D1 | Idempotent staging by `(batch_id, import_ref)`; re-stage updates in place while STAGED; refused after | **PASS** | 00085 B1, B2 (idempotency), B3 (Bengali preserved) |
| D2 | STAFF denied stage (RPC) + direct DML + cross-owner read | **PASS** | 00085 A1, A2 (batch), C1, C2, C3 (record) |
| D3 | Dry-run purity: zero business rows written | **PASS** | 00085 E1 |
| D4 | State machine: `DRY_RUN_OK` iff zero blocking errors; blocked batch returns to DRAFT; run + audit rows | **PASS** | 00085 E2, E3, E5, E6, G1, G2, H1 |
| D5 | Hash returned by dry run (SHA-256 hex) | **PASS** | 00085 E4 |
| D6 | `v_import_schedule_rows` typed projection incl. fractional ranges + flags | **PASS** | 00085 F1 |
| D7 | Apply atomicity: injected failure rolls back everything; retry safe | **PASS** | 00086 test D7 (atomicity + retry) |
| D8 | `rollback_import_batch` removes exactly created rows; refuses after downstream activity | **PASS** | 00086 tests D8, D8-refusal |

## 6. New behavior — area 5 (hash gate)

| # | Assertion | Status | Evidence |
|---|---|---|---|
| E1 | Hash deterministic across sessions/computations; SHA-256 hex | **PASS** | 00086 test E1 |
| E2 | One-character payload change → different hash; revert restores it | **PASS** | 00086 tests E2, E2b |
| E3 | Apply refused on DRAFT / wrong hash echo / mismatched approved hash | **PASS** | 00086 E3a, E3b, E4d, E5a |
| E4 | Approve only from `DRY_RUN_OK`; stores approver + approved hash; audited | **PASS** | 00086 E3b, E4a, E4c, E4e, E4f |
| E5 | Stale approval: post-approval payload change → apply refuses, state unchanged; reverting the payload restores the approved hash and apply succeeds | **PASS with limitation** | 00086 E5a–d, E6a. **Limitation:** the refusal aborts the RPC transaction, so no refusal audit row can persist; the test explicitly asserts no apply audit. Successful approve/apply/rollback are audited |
| E6 | Clean path: validated → approved → applied; customer created exactly once; idempotent replay | **PASS** | 00086 E6a–l |
| E7 | STAFF refused approve/apply/rollback | **PASS** | 00086 E4c, E7a, E7b |
| E8 | Stage after approval refused (payload frozen) | **PASS** | 00086 test E4g |

## 7. Security summary (cross-area)

| Layer | Mechanism | Evidence |
|---|---|---|
| Actor binding | `require_admin()` / `require_company_member()` — actor is always `auth.uid()`; caller-supplied id may only echo | `00012:29`, `00070:108`; R3 test 4; 00085/00086 STAFF denial tests |
| Legacy header creation | `create_legacy_bmr_header` calls `require_admin` first; `security definer` with `search_path=public`; revoked from public/anon; granted to authenticated | 00083 lines 190–284; test 4/4b PASS |
| Staging writes | RPC-only (direct DML revoked) + ADMIN RLS policies + RPC gate | 00085 tests 3, 3b, 3c, 5 |
| Approval integrity | Hash echo verification at approve; recomputation inside the apply transaction | 00086 tests E1–E7 |
| Audit | Successful approve/apply/rollback write audit rows; **gate refusals abort the transaction and are not audited** (documented limitation) | 00071:108; 00086 E5 |
| Scope | Existing owner/company RLS untouched; staging follows the 00067/00068 pattern | 00085 §B; security/company-isolation suites PASS |

## 8. Assumptions register — resolved and remaining

Resolved by execution:

1. **PASS** — The eleven text-BMR RPC rewrites compile and behave identically (all 00082/00083 suites).
2. **PASS** — `pg_advisory_xact_lock` + single-RPC transaction semantics under concurrency (7/7 races).
3. **PASS** — `company_id_insert_guard` composes with the new staging-table triggers (00085 suite).
4. **PASS** — `jsonb::text` + ordered `string_agg` byte-determinism in this environment (00086 E1/E2).
5. **PASS** — No TS strictness fallout from `price: number | null` and `bmr_number: string` (`tsc` exit 0; production build clean after the property-detail localization fix: 9/9 static pages, TypeScript finished).
6. **PASS** — `Money`/`formatTaka` null behavior in the authenticated UI: EN and BN list/detail render the correct placeholder; `0` remains `৳0`.
7. **PASS** — Authenticated STAFF browser coverage on a disposable stack: BMR manual/auto numbering, leading-zero search, customer and property workflows, property ↔ BMR linkage, and STAFF permission enforcement.
8. **PASS** — Pre-G1 backup restoration: 10/10 tables match by row count and MD5 under the Supabase admin role.
9. **PASS** — `00080`/`00081` rollback scripts: 12/12 checks (guards → rollback → re-apply).

Remaining gaps and manual-review items:

- Localization gaps (UI-only): Bengali `Schedule pending` remains English; property detail page mostly English-only; auth pages English.
- **Resolved 2026-11-08:** the BMR link-plot picker previously rendered a `NULL`-price property as `৳0`. It now uses `formatTaka` with the locale placeholder (`Price not stated` / `মূল্য উল্লেখ করা হয়নি`); genuine zero remains `৳0`, and the stored value remains `NULL`. Verified EN/BN (24/24 browser checks).
- Orphan `audit_logs` FK: pre-existing live-data defect; decide document-only vs quarantine/repair separately.
- ADMIN UI MFA: no OTP handled; ADMIN-only behavior verified via authenticated API and DB tests.

**Bottom line: automated database, concurrency, rollback, backup-restore, build, and authenticated EN/BN UI evidence is PASS (57/57 automated checks; 12/12 prerequisite rollback checks; 10/10 restore-integrity checks; 25/25 post-apply smoke checks with 1 UI gap). Migrations `00080`–`00086` were applied to the local DB under explicit approval and verified: schema correct, counts/checksums unchanged, staging tables empty. No import payload has been generated, no G2 writes occurred, and the remote project was not touched. G2 remains a separate final-preview and hash approval.**

**G1 follow-up (2026-11-08/09): 81/81 executable checks PASS (10/10 unit, 24/24 authenticated EN/BN browser, 47/47 allocation UX), 0 browser console errors, and all static gates green. The two accepted UI defects are resolved; fake fixtures were inventoried (5 customers, 8 properties, 5 BMRs, 5 links, 3 payments, 6 allocations) and preserved. No migration, staging row, import payload, or PDF extraction manifest was changed. G2 remains blocked pending explicit approval of the complete final import preview and matching SHA-256.**
