# G1 Follow-up Report

**Status: G1 FOLLOW-UP PASS — G2 NOT STARTED, STILL BLOCKED**

- Verification date: 2026-11-08 (evidence finalized 2026-11-09, +06:00).
- Scope: the two accepted G1 follow-up UI defects, EN/BN regression coverage, fake-fixture inventory, preservation checks, and a full rerun of the affected automated and authenticated browser suites.
- Stop condition: G2 import preview generation was **not** started. G2 requires explicit approval of the complete final import preview and its matching SHA-256.

## 1. Result summary

| Gate | Result | Evidence |
|---|---|---|
| Unit regression, EN + BN | **10/10 PASS** | `unit-test.log` |
| Authenticated EN/BN browser suite | **24/24 PASS**, 0 console errors | `browser-verify.log` |
| Allocation UX regression (STAFF, disposable stack) | **47/47 PASS** | `alloc-ux-verify.log` |
| Executable checks total | **81/81 PASS** | `g1-followup-results.csv` |
| TypeScript `tsc --noEmit` | exit `0` | `tsc.log` |
| Targeted ESLint | exit `0` | `eslint.log` |
| `py_compile` both browser suites | exit `0` | `py-compile.log` |
| Static/database/preservation gates | **20/20 PASS** | `g1-followup-results.csv` rows `S01`–`S20` |
| Screenshots | 8 captured, non-empty; key EN/BN states visually checked | `screenshots/` |
| Fake fixtures | inventoried, preserved, not deleted or modified | `fake-data-inventory.csv`, `disposable-inventory.txt` |

The 81 executable checks are 10 unit + 24 browser + 47 allocation UX. The results CSV also carries 20 static-gate rows, for 101 evidence rows in total. Every row is `PASS`.

## 2. Defect 1 — NULL price in the BMR link-plot picker

### Root cause

The picker built its option labels with `Number(p.price).toLocaleString("en-IN")`. `Number(null)` is `0`, so a property whose stored price is `NULL` was presented as `৳0`. The total-cost hint had the same coercion (`Number(property.price) || 0`).

### Fix

- `components/bmr/link-plot-form.tsx` now calls the shared `formatTaka(p.price, priceNotStated)` path for option labels.
- The total-cost hint keeps an unknown price unknown: `const totalCost = property ? property.price : null`, then `formatTaka(totalCost, priceNotStated)`.
- The placeholder comes from the existing locale catalog, so there is one formatting path for EN and BN.
- No property record is rewritten. `NULL` remains `NULL`; a genuine `0.00` remains `0.00`.

### Verified behavior

| Locale | NULL price | Genuine zero price |
|---|---|---|
| EN | `Price not stated` | `৳0` |
| BN | `মূল্য উল্লেখ করা হয়নি` | `৳0` |

Browser checks cover the picker label, the selected-property total-cost hint, and the zero-price control in both locales:

- `B02`–`B07`: EN picker, six checks.
- `B08`–`B13`: BN picker, six checks.
- Screenshots: `01-link-plot-picker-en.png`, `02-link-plot-null-selected-en.png`, `03-link-plot-zero-selected-en.png`, `04-link-plot-picker-bn.png`, `05-link-plot-null-selected-bn.png`, `06-link-plot-zero-selected-bn.png`.

## 3. Defect 2 — `LEGACY_PENDING` payment-block wording

### Root cause

The payment wizard used `initial.targets.length === 0` to mean “this BMR has no outstanding balance.” A `LEGACY_PENDING` BMR also has zero targets, because its historical schedule has not been reconstructed, not because its balance is zero. The same conflation produced the all-zero ledger summary and the “no unpaid obligations” empty state.

### Fix

- `scheduleSource` is now carried through:
  - `app/actions/payment.ts` — `RecordPaymentInitialData.scheduleSource` and the action response.
  - `app/(app)/financial/payments/new/page.tsx` — server-rendered initial data.
  - `components/bmr/record-payment-sheet.tsx` — sheet-to-wizard handoff.
  - `components/payment/record-wizard.tsx` — `RecordPaymentInitial.scheduleSource` and legacy-specific rendering.
- The wizard now distinguishes `isLegacyPending` from a fully paid generated BMR:
  - `const isLegacyPending = initial.scheduleSource === "LEGACY_PENDING";`
  - `const hasNoOutstandingBalance = initial.targets.length === 0 && !isLegacyPending;`
- For a legacy BMR, the all-zero `FinancialSummary` is replaced by an explicit “totals unavailable until finalized” note.
- The allocation block and empty state use dedicated EN/BN legacy messages, not the “no outstanding balance” copy.

### Exact EN copy

- Block: `This BMR's historical schedule is still pending. A payment cannot be allocated until that schedule is finalized; the outstanding balance has not been confirmed as zero.`
- Empty state: `This BMR's historical schedule is still pending. Allocation targets will appear once it is finalized; this does not mean the outstanding balance is zero.`
- Summary: `Ledger totals are unavailable until this BMR's historical schedule is finalized.`

### Exact BN copy

- Block: `এই বিএমআরের ঐতিহাসিক সময়সূচি এখনও অপেক্ষমাণ। সময়সূচি চূড়ান্ত না হওয়া পর্যন্ত পেমেন্ট বরাদ্দ করা যাবে না; বকেয়া ব্যালেন্স শূন্য বলে নিশ্চিত করা হয়নি।`
- Empty state: `এই বিএমআরের ঐতিহাসিক সময়সূচি এখনও অপেক্ষমাণ। চূড়ান্ত হলে বরাদ্দের লক্ষ্য দেখাবে; এর অর্থ এই নয় যে বকেয়া ব্যালেন্স শূন্য।`
- Summary: `এই বিএমআরের ঐতিহাসিক সময়সূচি চূড়ান্ত না হওয়া পর্যন্ত লেজারের মোট হিসাব পাওয়া যাবে না।`

Browser checks confirm the block names the pending historical schedule, does not claim “no outstanding balance,” does not imply the balance is zero, and leaves Continue disabled:

- `B14`–`B19`: EN legacy, six checks.
- `B20`–`B23`: BN legacy, four checks.
- `B24`: no browser console errors.
- Screenshots: `07-legacy-block-en.png`, `08-legacy-block-bn.png`.

## 4. Regression coverage

### Unit suite — `tests/g1-followup-regression.test.mjs` (10/10)

- EN: NULL/undefined prices use the localized placeholder.
- EN: link-plot option label uses the placeholder for NULL.
- EN: a genuine zero price is still `৳0`.
- EN: legacy pending copy names the pending schedule.
- BN: NULL/undefined prices use the localized placeholder.
- BN: link-plot option label uses the placeholder for NULL.
- BN: a genuine zero price is still `৳0`.
- BN: legacy pending copy names the pending schedule.
- The link-plot picker delegates money formatting to `formatTaka` (and no longer calls `Number(p.price).toLocaleString`).
- The payment wizard distinguishes `LEGACY_PENDING` from a fully paid BMR.

### Authenticated browser suite — `tests/g1-followup-verify.py` (24/24, 0 console errors)

- 1 authenticated STAFF sign-in.
- 6 EN picker checks: NULL label, NULL not `৳0`, genuine zero `৳0`, selected NULL total cost, selected NULL not `৳0`, selected zero remains `৳0`.
- 6 BN picker checks: the same six assertions with the Bengali placeholder.
- 6 EN legacy checks: ledger-zero summary replaced, pending schedule explained, no “no outstanding balance” claim, no zero-balance implication, Continue disabled, block reached for screenshot.
- 4 BN legacy checks: ledger-zero summary replaced, pending schedule explained, no balance-zero claim, block reached for screenshot.
- 1 console-error check: none.

### Allocation UX suite — `tests/alloc-ux-verify.py` (47/47)

The suite is now parameterizable via `APP_URL`, `APP_EMAIL`, `APP_PASSWORD`, `CDP_PORT`, `SHOT_DIR`, and `ALLOC_UX_LOG`. It was rerun as STAFF against the disposable stack. The disposable ADMIN account redirects to MFA enrollment, so the STAFF run is the valid authenticated result. Coverage includes the legacy-pending gate, the three allocation cases (`2,800`, `6,000`, `15,000`), top-summary wording, row/checkbox alignment, horizontal overflow, and the 375 px mobile state.

### No financial or stored-value changes

- The work is presentation and initialization-data plumbing only. No ledger calculation, payment RPC, or property price value was changed.
- Local DB business counts and checksums are unchanged from G1: `bmr_md5=f9e15ba45db737122e6a11b047a7b7c4`, `props_md5=a588b4e3b813d93f11996d663847f6cb`.
- Disposable fake BMRs `00102`, `102`, and `LEGACY-G1-001` still have 0 payments and 0 allocations.
- Disposable price edge cases remain: 3 `NULL` prices and 1 genuine zero price.

## 5. Fake-data inventory

The disposable stack was seeded with the G1 baseline and then used for authenticated smoke/follow-up checks. The full row-level inventory is in `fake-data-inventory.csv`; the raw query output is in `disposable-inventory.txt`. Nothing was deleted or modified during this follow-up.

### Customers (5: 3 seeded baseline, 2 smoke-created)

| ID | Name | Provenance | Owner | State |
|---|---|---|---|---|
| `00000000-0000-0000-0000-000000000200` | Asif Rahman (fake) | seeded baseline | Dev Admin | ACTIVE |
| `00000000-0000-0000-0000-000000000201` | Fatema Begum (fake) | seeded baseline | Dev Admin | ACTIVE |
| `00000000-0000-0000-0000-000000000202` | Rahim Uddin (fake) | seeded baseline | Dev Admin | ACTIVE |
| `9c551a67-ca82-483d-b1bf-d95f5833238e` | G1 Test Customer (fake) | smoke-created | Dev Staff | ACTIVE |
| `a1136a28-bd2b-4888-a77b-1d926c7e7de9` | G1 Smoke Customer 20261107 (fake) | smoke-created | Dev Staff | ACTIVE; NID `G1-FAKE-NID-20261107`; email `g1.smoke.20261107@example.test` |

### Properties (8: 4 seeded baseline, 3 smoke-created, 1 follow-up fixture)

| ID | Plot | Price | State | Provenance / Link |
|---|---|---|---|---|
| `00000000-0000-0000-0000-000000000300` | 101 | `500000.00` | BOOKED | seeded; linked to BMR 100 |
| `00000000-0000-0000-0000-000000000301` | 102 | `500000.00` | BOOKED | seeded; linked to BMR 100 |
| `00000000-0000-0000-0000-000000000302` | 103 | `420000.00` | BOOKED | seeded; linked to BMR 101 |
| `00000000-0000-0000-0000-000000000303` | 104 | `420000.00` | AVAILABLE | seeded |
| `7908d677-2ec2-4c30-bfb7-77cd1c36d57a` | `G1-NULL-PRICE` | `NULL` | BOOKED | smoke-created; linked to BMR `00102` |
| `4c7bbfd2-32ae-4ade-8c95-d574af7cfe1d` | `G1-ZERO-PRICE` | `0.00` | AVAILABLE | smoke-created |
| `15528340-93d2-4a96-b0f0-baccec48fc67` | `G1-SMOKE-NULL-20261107` | `NULL` | BOOKED | smoke-created; linked to BMR `102` |
| `6f6b258c-6da0-4c6a-ac08-6ae51812b4fe` | `G1-FOLLOWUP-NULL-20261108` | `NULL` | AVAILABLE | follow-up picker fixture created by direct SQL; not linked |

### BMRs (5: 2 seeded baseline, 3 smoke-created)

| ID | Number | Schedule | State | Owner | Financial rows |
|---|---|---|---|---|---|
| `e2e4a2bc-51f4-4eb7-9ad9-159c984b04bd` | `100` | GENERATED, 50 installments × `2800.00` | ACTIVE | Dev Admin | 3 payments, 6 allocations (seeded baseline) |
| `8a1307cf-a414-4952-8f08-1e0f211e96cf` | `101` | GENERATED, 50 installments × `2800.00` | ACTIVE | Dev Admin | 0 payments, 0 allocations |
| `05da37c8-ed41-418e-9829-c0f2a7548ed4` | `00102` | GENERATED, 50 installments × `2800.00` | ACTIVE | Dev Staff | 0 payments, 0 allocations |
| `1fd51dd8-a5a0-4ce1-a413-50494a3347b8` | `102` | GENERATED, 50 installments × `2800.00` | ACTIVE | Dev Staff | 0 payments, 0 allocations |
| `234fbf24-f7c7-44bd-926a-b917e404b60d` | `LEGACY-G1-001` | LEGACY_PENDING, no terms, no installments | ACTIVE | Dev Admin | 0 payments, 0 allocations |

### Relationships (5: 3 seeded baseline, 2 smoke-created)

| ID | Link | Booking | Received | State | Provenance |
|---|---|---|---|---|---|
| `134d2d95-a144-4f52-a66c-c65e9f7fe83c` | BMR 100 → plot 101 | `50000.00` | `20000.00` | ACTIVE | seeded baseline |
| `14007eef-3d30-4946-bff3-c7e3d3f2d576` | BMR 100 → plot 102 | `50000.00` | `20000.00` | ACTIVE | seeded baseline |
| `0e571be1-f994-4234-a979-537cbc9efb48` | BMR 101 → plot 103 | `50000.00` | `0.00` | ACTIVE | seeded baseline |
| `8bf4a3fd-5029-41d7-9610-23883885a66c` | BMR `00102` → `G1-NULL-PRICE` | `5000.00` | `0.00` | ACTIVE | smoke-created |
| `571f5e11-be90-480a-bac0-7949bd170fe6` | BMR `102` → `G1-SMOKE-NULL-20261107` | `1000.00` | `0.00` | ACTIVE | smoke-created |

### Payments and allocations

The 3 payments and 6 allocations all belong to seeded BMR `100` and Dev Admin. They are the disposable baseline, not smoke-created financial rows. The smoke-created BMRs have no financial rows, so the follow-up checks did not alter balances or allocation history.

## 6. Preservation and invariants

| Check | Result |
|---|---|
| Git HEAD | `bc37badbb2e5f6616edbb87eef527baccec7992c` (unchanged) |
| Follow-up source/test changes | uncommitted, as required (`final-git-preservation.txt`) |
| Migration files | 86 SQL files; newest is `00086_import_apply_gate.sql`; no new migration |
| Migrations `00080`–`00086` SHA-256 | **7/7 match** the G1 report (`final-migration-hashes.txt`) |
| Local DB identity | `postgres`, system identifier `7682311328174899237` |
| Local migration ledger | `00086`, 86 rows |
| Local counts | BMRs `56`, properties `91`, installments `3610`, allocations `1280`, customers `62`, profiles `118`, NULL prices `0` |
| Local checksums | `bmr_md5=f9e15ba45db737122e6a11b047a7b7c4`; `props_md5=a588b4e3b813d93f11996d663847f6cb` |
| Local staging | batches/records/runs `0/0/0` |
| Disposable counts | customers `5`, properties `8`, BMRs `5`, links `5`, payments `3`, allocations `6`, installments `200`, development charges `2` |
| Disposable staging | batches/records/runs `0/0/0` |
| Fake BMR financial rows | `00102`, `102`, `LEGACY-G1-001`: 0 payments, 0 allocations |
| Sealed G1 evidence | **41/41 files verified, 0 mismatches** against `15-evidence-sha256.txt` |
| PDF extraction manifest | unchanged timestamp `2026-10-28 03:18:26`; SHA-256 `E3ED45FEAAD12B4391528688FC1D8350FED61164D3A643B2CA5B040042C0081D` |
| Pre-existing import preview | unchanged timestamp `2026-10-28 03:18:26`; SHA-256 `15BB29D2C3AA9F390054006566E5699BD422BF2AB69D6593CE592F6368667BB9` |
| Batch-root artifacts | no file modified since `2026-11-01` |
| Apps | local `/login` HTTP `200`; disposable `/login` HTTP `200` |

No import payload was generated, no staging row was written, and no import preview/apply was run.

## 7. Evidence index

| File | Contents |
|---|---|
| `G1-FOLLOWUP-REPORT.md` | This report |
| `g1-followup-results.csv` | 81 executable checks + 20 static gates, all `PASS` |
| `SHA256SUMS.txt` | SHA-256 manifest for this follow-up evidence directory |
| `unit-test.log` | 10/10 unit regression output |
| `browser-verify.log` | 24/24 authenticated EN/BN browser output |
| `alloc-ux-verify.log` | 47/47 allocation UX output |
| `tsc.log`, `eslint.log`, `py-compile.log` | Static-gate exit codes |
| `final-local-db-invariants.txt` | Local DB identity, counts, checksums, staging |
| `final-disposable-db-invariants.txt` | Disposable counts, fake-BMR financials, price edge cases |
| `final-migration-hashes.txt` | `00080`–`00086` hash comparison |
| `final-app-http.txt` | Local and disposable `/login` status |
| `final-git-preservation.txt` | HEAD, scoped status, diffstat, migration count |
| `final-artifact-preservation.txt` | G1 manifest verification and manifest/preview hashes |
| `fake-data-inventory.csv` | Row-level fake-data inventory with provenance and ownership |
| `disposable-inventory.txt` | Raw disposable inventory query output |
| `screenshots/` | 8 EN/BN picker and legacy-block screenshots |
| `alloc-ux-shots/` | 5 allocation UX screenshots, including mobile |
| `local-app-dev-final.log` | Local app restart log (webpack) |
| `disposable-app-dev.log` | Disposable app log |

## 8. Residual gaps and G2 blockers

The accepted follow-up defects are resolved. The following items remain outside this follow-up and are not claimed as fixed:

- Bengali `Schedule pending` on the BMR detail surface remains English; property detail is mostly English-only; auth pages remain English. These are the previously documented localization gaps.
- ADMIN UI MFA was not exercised; ADMIN-only behavior is covered by authenticated API/DB tests. The disposable STAFF account was used for the UI rerun.
- The disposable fake fixtures remain in place by design. Any cleanup requires a separately reviewed cleanup plan; no fake customer, property, BMR, relationship, payment, or allocation was deleted or modified.
- Open G2 blockers remain: project name approval, BMR 101, BMR 111, and the three cancelled/transferred accounts.
- G2 requires explicit approval of the complete final import preview and its matching SHA-256. The preview has not been generated as part of this work.

## 9. Gate statement

**G1 follow-up verification is complete. 81/81 executable checks PASS; 20/20 static gates PASS; 0 browser console errors; fixtures and sealed evidence preserved. G2 remains blocked and was not started.**
