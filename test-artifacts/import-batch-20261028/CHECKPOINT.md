# Checkpoint — PDF extraction, bilingual plan, and approval gate

**Date:** 2026-10-29 (revision 4)  
**Batch:** `import-batch-20261028`  
**Account:** `ahanaf2204@gmail.com` (Ahanaf Kabir, ADMIN, local Supabase)  
**Source:** `C:\Users\User\Downloads\CamScanner 10-27-2026 00.12.pdf` (15 pages, scanned)  
**State:** Extraction complete; plan set complete; consolidated approvals recorded (a–k); bilingual Phase 1 implemented, browser-verified, and **accepted by the user** (acceptance is NOT migration approval). **Migration review package COMPLETE and awaiting user review** (`migration-review/`). Zero business records written. No schema/DB change. No migration applied.

## 0. Revision 2 — requirement correction (applies to everything below)

The user corrected the framing: **REMS is a bilingual business application. The PDF supplies the original business data; it does not dictate UI language, layout, or numbering conventions.**

- Interface: English + বাংলা via a proper selector. Bangla is optional, never app-wide. Switching language must never alter, translate, or corrupt stored records. (Inspection result: **no localization architecture exists** — `bilingual-plan.md` §1.)
- Stored business data keeps its original script exactly (Bengali stays Bengali; English stays English; no transliteration, ever).
- **Operational numbers use Western digits in both languages**: BMR numbers, customer IDs, plot numbers (`এ/412`), installment numbers (`Installment 1` / `কিস্তি 1`), amounts, dates, references, totals. This supersedes the earlier "keep Bengali digits in plot display" decision; raw source strings remain in staging for audit.

## 1. What is done

| Work item | Status | Artifact |
|---|---|---|
| Confirm authenticated workspace/account | PASS | `ui-test-report.md` T-01 |
| Render all 15 pages and inspect headers/tables/handwriting | PASS | `pages/page-01.png`…`page-15.png`, `crops/` |
| Extract 13 account statements with page/row provenance | PASS | `extraction-manifest.json` |
| Flatten all payment-table rows to CSV | PASS | `payment-rows.csv` (243 rows) |
| Arithmetic reconciliation and discrepancy list | PASS | `reconciliation-report.md` |
| Map source fields to REMS schema + revision-2 addendum | PASS | `field-mapping.md` §5 |
| Bilingual architecture + Phase 1 plan | APPROVED (k) | `bilingual-plan.md` |
| Bilingual Phase 1 implementation (code only, no DB) | DONE — build passes | `lib/i18n/*`, `components/i18n/*`, `app/layout.tsx`, shell/nav, Dashboard, 5 list pages, installments table |
| i18n Phase 1 browser verification (matrix §7) | PASS with recorded gaps | `i18n-test-report.md`, `screenshots/i18n-*.jpeg` |
| Staging/import design (schema, state machine, apply, tests) | READY FOR APPROVAL | `staging-import-plan.md` |
| Legacy text BMR-number migration design | READY FOR APPROVAL | `legacy-bmr-plan.md` |
| `LEGACY_PENDING` header-mode + staged schedule design | READY FOR APPROVAL | `legacy-schedule-plan.md` |
| Project-name review (none printed in PDF) | BLOCKED on client | `project-name-review.md` |
| Held-accounts report (315/1908, 155/1912, 1929) | HELD | `held-accounts-report.md` |
| Preflight of the 8 ready accounts (revision-2 conventions) | PASS | `preflight-report.md` / `.json` |
| Approval preview (original extraction gate) | READY | `IMPORT-PREVIEW.md`, `import-preview.json` |
| Cross-artifact verification | PASS 28/28 | `verify_artifacts.py` output |
| Safe UI checks (read-only + unsaved form input) | PASS/FAIL as recorded | `ui-test-report.md`, `screenshots/` |

## 2. Verified counts

- 15 pages; 13 distinct customers; 13 BMR accounts (10 standard first-package + 3 transferred/cancelled).
- 17 property references: 16 unambiguous plots + 1 ambiguous trailing `এ` in `এ/৩৯৮/৩৯৯/এ` (BMR 111).
- 13 bookings; 243 payment-table rows; 236 installment rows excluding forfeiture/refund; 419.0 installment units covered.
- 226 uncertainty flags across 120 rows; 4 duplicate-reference groups; 4 shared IMR values.
- Financial sums as written: booking 315,000; installment rows 1,177,355; outside-table cheque notes 94,000; forfeiture 2,350; refund 23,080; all amount rows 1,296,785 BDT. These are **terms, not confirmed receipts**.
- Only BMR 101 has a printed total (280,800 ≠ 136,000 extracted); also holds katha `8 (চার)` and a handwritten alternate phone `০১৮১৯৭৩২৭৪১৭` outside the phone box (boxed: `638638`) — both preserved with flags.
- Preflight (8 ready accounts: 105, 107, 113, 114, 115, 126, 127, 147): 8 customers, 1 project, 9 plots, 8 headers, 8 booking links, 145,000 BDT booking terms, 0 official payments/installments, 171 staged rows (79 certain / 92 uncertain).

## 3. Decisions already made (user-directed)

1. Extraction approved for **certain rows only**; the 120 uncertain rows stay staged for manual review.
2. Legacy BMR policy: authorized users may enter existing BMR/TMR numbers on create/import; exact format preserved; duplicates prevented in scope; automatic numbering continues when no number is given. Design: single text `bmr_number` (migration `00082_bmr_number_text.sql` sketch in `legacy-bmr-plan.md`) — **pending approval**.
3. One project for this batch; block stored inside `plot_number` (`এ/412`); no project name invented.
4. Installments: import verified customers/project/properties/headers/bookings first; **all historical installment/payment rows stay staged** until a reviewed data model is approved; no financial logic changes.
5. Cancelled/transferred accounts `315/1908`, `155/1912`, `1929`: held, staging-only, separate report (`held-accounts-report.md`); `আব্দুল মালেক` remains two customers.
6. Import mechanism: idempotent staging batch, stable import refs, dry-run first, final-preview approval gate before any write (`staging-import-plan.md`) — **pending approval**.
7. Bilingual Phase 1 **APPROVED (k) and IMPLEMENTED**: cookie locale (`rems_locale`), typed en+bn catalog, provider, visible English/বাংলা selector, `lang` attribute, vendored Noto Sans Bengali (OFL). Scope done: shell/nav, Dashboard, Customers/BMR/Properties/Payments/Installments lists, empty states, installments table. Two defects found and fixed in verification (Bengali-numeral date leak, untranslated inventory strip). Residuals (forms/detail pages, `ActionError` wiring, Playwright spec) recorded in `i18n-test-report.md` §4.

## 4. Approval gate — RESOLVED 2026-10-28 (see `DECISIONS-20261028.md`)

| # | Decision | Outcome |
|---|---|---|
| a | Project name | BLOCKED — client must supply; customers may proceed only if valid without project/property/BMR dependencies |
| b | BMR 101 katha `8 (চার)` | BLOCKED — BMR 101 held in staging; both readings flagged |
| c | BMR 101 phone | BLOCKED — both numbers preserved; no primary/alternate until confirmed |
| d | BMR 111 plot `এ/৩৯৮/৩৯৯/এ` | BLOCKED — held in staging; competing interpretations recorded |
| e | Plot convention | APPROVED — `এ/412` style; Latin mapping rejected |
| f | Text `bmr_number` migration | APPROVED IN PRINCIPLE — migration plan + rollback + regression tests must be reviewed, then explicitly approved, before applying |
| g | `LEGACY_PENDING` header mode | APPROVED — same review-before-apply condition |
| h | `properties.price` nullable | APPROVED IN PRINCIPLE — final plan approval required before applying |
| i | Import role | APPROVED — ADMIN-only, server-side, auditable |
| j | Final-preview gate | APPROVED — hash-gated apply; design approval ≠ payload approval |
| k | Bilingual Phase 1 | APPROVED — implementation authorized (code only; no DB changes) |

## 5. Next steps

1. **DONE (rev 4):** bilingual Phase 1 accepted by the user based on `i18n-test-report.md`; accepted as completed — explicitly NOT treated as approval for any database change.
2. **DONE (rev 4) — migration review package prepared, nothing applied:** `migration-review/` contains `README.md` (overview, ordering, gates, evidence classes), five per-area analyses (`area-1-bmr-number-text.md` … `area-5-hash-approval-gate.md`), `regression-matrix.md`, draft migrations `drafts/00082`–`00086` (OUTSIDE `supabase/migrations/`), `drafts/rollback/00082`–`00086`, and draft test suites `drafts/tests/` (never executed). Key new findings recorded there: `formatTaka(null)` returns `৳0` (a nullable-price display defect to fix with area 3); `v_bmr_ledger` aggregates are `coalesce`-wrapped so a zero-installment LEGACY_PENDING header yields 0 not NULL; `is_trusted_infra` = superuser/bypassrls/relowner (how definer RPCs bypass guards).
3. **NEXT — waiting on the user (G1):** explicit approval of the migration package (per migration or as a set). After G1: copy drafts into `supabase/migrations/`, generate the nine mechanical RPC rewrites in full (area 1 §C2), make the specified app changes, register + run the full Docker test suite (`supabase/tests/run_tests.ps1`), run `tsc --noEmit` + `next build` + browser pass, and report results. Anything failing returns to review.
4. **THEN (G2, separate):** prepare the final import preview with exact payloads + deterministic SHA-256; wait for explicit hash approval before importing any record. Project name (a) and BMR 101/111 (b/c/d) remain hard blockers for their dependent records.
5. Open review questions surfaced for the user: R1 (enforce NULL terms for LEGACY_* — drafted tighter than the plan sketch), R2 (block payments on pending headers entirely — drafted as blocked), create_legacy_bmr_header under `require_company_member` vs `require_admin`, and whether the ADMIN-only `correct_bmr_number` correction RPC is included now or deferred (drafted: deferred).

## 6. Resume commands

```powershell
$env:PYTHONIOENCODING='utf-8'
python test-artifacts/import-batch-20261028/build_manifest.py   # regenerate manifest/CSV/preview/reconciliation
python test-artifacts/import-batch-20261028/make_preview.py     # regenerate IMPORT-PREVIEW.md
python test-artifacts/import-batch-20261028/preflight.py        # regenerate preflight-report.{md,json}
python test-artifacts/import-batch-20261028/verify_artifacts.py # 28 consistency checks
```

## 7. Guardrails observed

- No password/OTP requested or stored.
- No project restart, Supabase reset, reinstall, or working-tree revert.
- No existing account records modified.
- No PDF business records imported; no schema, financial-logic, or localization code changed.
- UI interactions were read-only or unsaved form input; no destructive test executed.
- Environment notes: Bengali output needs `$env:PYTHONIOENCODING='utf-8'` in PowerShell; `rg` unavailable (use grep tool / `Select-String`); bracketed paths need `-LiteralPath`.
