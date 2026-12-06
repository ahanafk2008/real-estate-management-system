# G1 Final Execution Report

**Status: G1 EXECUTION PASS — G2 NOT STARTED**

- Execution date: 2026-11-07, 21:58–22:09 (+06:00); evidence finalized 2026-11-08.
- Authorization: explicit local-only G1 approval dated 2026-11-07.
- Target: `supabase_db_real-estate-management-system`, `127.0.0.1:54998`.
- Identity verified immediately before apply: `postgres | 7682311328174899237 | 00079 | 56`.
- Final migration: `00086`; migration history rows: `86`.
- Regression harness: **57 / 57 PASS, 0 FAIL**.
- Remote project `rems-dev` was not targeted or modified.

## 1. Pre-flight and authorization boundary

| Check | Result | Evidence |
|---|---|---|
| Host TCP `127.0.0.1:54998` reachable | PASS | `execution/00-preflight-target.txt` |
| In-container identity | `7682311328174899237`, pre-apply `00079`, 56 BMRs | `execution/00-preflight-target.txt` |
| Separate client-container identity | same system identifier, `00079`, 56 BMRs | `execution/00-preflight-target.txt` |
| `.temp/project-ref` linked remote | `niogbmdctvlncxnylfez` (rems-dev), **not** the target | `execution/00-preflight-target.txt` |
| Backup size | `2,567,559` bytes | `execution/01-preflight-backup-hashes-tree.txt` |
| Backup SHA-256 | `ED378B819043B659D448E3157F2EF6D637CCBB3114FEF4940F0BAEC6AE91B14E` | `execution/01-preflight-backup-hashes-tree.txt` |
| Working tree | HEAD `bc37bad`; 116 modified tracked, 1,130 untracked, 0 deleted | `execution/01-preflight-backup-hashes-tree.txt` |
| Migration folder count before copy | 81 SQL files | `execution/01-preflight-backup-hashes-tree.txt` |
| Migration folder count after copy | 86 SQL files | `execution/03-post-copy-hashes.txt` |

The seven approved migration files were hashed before copying `00082`–`00086` into `supabase/migrations/`, and hashed again after copying. All seven matched.

| Migration | SHA-256 |
|---|---|
| `00080_land_registration_deed_authorization_guard.sql` | `B91EADB2F3C6D119FD3447B12D05C8C61F948C7AC09C6D57B57BDF5D4C267F96` |
| `00081_document_parent_lifecycle_guard.sql` | `AE651368CEF64DFA9E8B260E2D7AF7D33AEB79EF1D037FBA269EF166609F2B37` |
| `00082_bmr_number_text.sql` | `B11FA2BA78C76BB1D60873F5870E1B72098B8E98C239047FEAA62767E3F8CF2E` |
| `00083_legacy_schedule_mode.sql` | `B0A6EBA6203C900AF0E82CD28A65AC7037C738A6F4CC5A97AC720C033C0A366B` |
| `00084_properties_price_nullable.sql` | `DED92383A689414E5796DABFB180464A650D73457F80C883A22240416ECA9B4D` |
| `00085_import_staging.sql` | `EBF09F31EDA37083DD654ADC092F7F4BCA39B588E94941621BC0AF14726BF75B` |
| `00086_import_apply_gate.sql` | `7DD44E381428E75A09E72623581A3624CD523E7D304F1CDB71ADF4FF8AEC0D9F` |

## 2. Apply result

Command used:

```powershell
npx supabase migration up
```

The CLI reported target `local stack (127.0.0.1:54998)` and applied, in order:

`00080` → `00081` → `00082` → `00083` → `00084` → `00085` → `00086`

Exit code: `0`.

No `supabase db push`, `--remote`, or `--linked` was used.

Evidence: `execution/04-apply.log`.

## 3. Post-apply schema verification

| Expected change | Observed | Result |
|---|---|---|
| Migration history contains `00080`–`00086` | all seven present; `max(version)=00086`, count `86` | PASS |
| `bmr_accounts.bmr_number` is text | `text` / `text` | PASS |
| `properties.price` nullable numeric | `is_nullable=YES`, `numeric` | PASS |
| `bmr_accounts.schedule_source` NOT NULL default `GENERATED` | `is_nullable=NO`, default `'GENERATED'::text` | PASS |
| `bmr_accounts.bmr_schedule_terms` present | constraint present | PASS |
| `trg_payment_allocations_legacy_guard` present | trigger present | PASS |
| Import staging tables empty | `0 / 0 / 0` | PASS |
| Existing BMR schedule source | `GENERATED` × 56 | PASS |
| `bmr_number_seq` state | `last_value=316`, `is_called=t` | PASS |

Evidence: `execution/05-post-apply-verification.txt`.

## 4. Data invariant comparison

| Metric | Pre-apply | Post-apply | Post-smoke | Result |
|---|---|---|---|---|
| BMR accounts | 56 | 56 | 56 | PASS |
| Properties | 91 | 91 | 91 | PASS |
| Installments | 3,610 | 3,610 | 3,610 | PASS |
| Payment allocations | 1,280 | 1,280 | 1,280 | PASS |
| Customers | 62 | 62 | 62 | PASS |
| Profiles | 118 | 118 | 118 | PASS |
| NULL prices | 0 | 0 | 0 | PASS |
| `bmr_md5` | `f9e15ba45db737122e6a11b047a7b7c4` | same | same | PASS |
| `props_md5` | `a588b4e3b813d93f11996d663847f6cb` | same | same | PASS |
| Staging rows | 0/0/0 | 0/0/0 | 0/0/0 | PASS |

No existing local record was created, updated, or deleted by the G1 apply or the authenticated read-only smoke checks.

Evidence: `execution/02-pre-apply-baseline.txt`, `execution/05-post-apply-verification.txt`, `execution/11-post-smoke-local-state.txt`.

## 5. Regression harness

- Command: `powershell -NoProfile -ExecutionPolicy Bypass -File test-artifacts\import-batch-20261028\migration-review\run_g1_review.ps1`
- Outcome: `G1 REVIEW: PASS`
- Exit code: `0`
- Rows: `57`
- PASS: `57`
- FAIL: `0`
- `g1-results.csv` SHA-256: `B2F1FB54D68BA089FB17EA98D172A7B29EA2F46D63319483E41BD03A2AB7F3AD`
- `g1-run.log` SHA-256: `4C9D39C76AF0A8CFDFDD982126D4DEF3022C77DFF2FC7F022DCADAED475F0B7E`

The harness `Get-MigrationFiles` function was changed to deduplicate by filename so reruns do not apply `00082`–`00086` twice after they were copied into `supabase/migrations/`. This is a harness-only change; no migration SQL was edited.

Evidence: `execution/06-regression-run.log`, `execution/post-apply-g1-results.csv`, `execution/post-apply-g1-run.log`.

## 6. Authenticated post-apply smoke tests

Local app: `http://localhost:3000`, seeded STAFF `staff@rems-dev.test`.

Disposable write-test app: `http://localhost:3010`, isolated `rems-g1-ui` stack (API `55099`, DB `55098`).

Summary: **25 PASS, 0 FAIL, 1 UI gap**.

### English / Bengali read-only checks (local DB)

| Check | Result | Screenshot |
|---|---|---|
| STAFF sign-in | PASS | — |
| BMR list search `100` returns BMR 100 | PASS | `browser-local/06-bmr-list-search-en.png` |
| BMR 100 detail: text number, 50 installments | PASS | `browser-local/01-bmr100-detail-en.png` |
| BMR 101 detail: Cancelled | PASS | text check |
| Customer Asif Rahman detail with BMR 100 | PASS | `browser-local/03-customer-asif-detail-bn.png` |
| Property Plot 101 detail with `৳5,00,000` | PASS | `browser-local/04-property-plot101-detail-bn.png` |
| Bengali locale switch and translated navigation | PASS | `browser-local/02-bmr100-detail-bn.png` |
| BMR number `100` preserved under Bengali locale | PASS | `browser-local/02-bmr100-detail-bn.png` |
| Settings shows role `STAFF` | PASS | `browser-local/05-settings-staff-bn.png` |
| STAFF redirected from ADMIN-only `/activity` to `/dashboard` | PASS | URL check |
| No browser console errors | PASS | console level=error empty |
| New BMR page loads | PASS | `browser-local/08-bmr-new-en.png` |

### Disposable write tests (fake data)

| Check | Result | Evidence |
|---|---|---|
| Manual BMR `00102` displays leading zeros exactly | PASS | `browser-disposable/01-bmr-00102-manual-detail-en.png` |
| Auto BMR `102` remains distinct from `00102` | PASS | `browser-disposable/02-bmr-102-auto-detail-en.png` |
| `LEGACY-G1-001` shows `Schedule pending` | PASS | `browser-disposable/03-bmr-legacy-pending-detail-en.png` |
| Legacy Record Payment blocked: “no outstanding balance … no unpaid obligations” | PASS | `browser-disposable/07-legacy-payment-blocked-en.png` |
| NULL price shows `Price not stated` (EN) | PASS | `browser-disposable/04-property-null-price-en.png` |
| NULL price shows `মূল্য উল্লেখ করা হয়নি` (BN) | PASS | `browser-disposable/05-property-null-price-bn.png` |
| Zero price still shows `৳0` | PASS | `browser-disposable/06-property-zero-price-en.png` |
| New customer created and audited | PASS | `browser-disposable/08-customer-created-en.png`; id `a1136a28-bd2b-4888-a77b-1d926c7e7de9` |
| New property created with blank price → `NULL` | PASS | `browser-disposable/09-...`, `10-...`; id `15528340-93d2-4a96-b0f0-baccec48fc67` |
| Property linked to BMR 102 with booking money `৳1,000` | PASS | `browser-disposable/11-...`, `12-...`, `13-...` |
| Link persisted with status ACTIVE and `booking_money_amount=1000.00` | PASS | `execution/12-post-smoke-disposable-state.txt` |
| STAFF redirected from `/activity` on disposable stack | PASS | URL check |
| No browser console errors | PASS | console level=error empty |

New disposable records used for write tests only:

- Customer `G1 Smoke Customer 20261107 (fake)` — `a1136a28-bd2b-4888-a77b-1d926c7e7de9`
- Property `G1-SMOKE-NULL-20261107` — `15528340-93d2-4a96-b0f0-baccec48fc67`, price `NULL`, status `BOOKED`
- Link: BMR `102` (`1fd51dd8-a5a0-4ce1-a413-50494a3347b8`) ↔ property above, booking money `1000.00`, received `0.00`

Disposable legacy BMR `LEGACY-G1-001` still has `0` payments and `0` payment allocations. Disposable staging tables remain `0/0/0`.

## 7. Gaps and notes

1. **UI gap — null price in plot picker.** In the BMR link-plot form, a property with `NULL` price is presented as `৳0` rather than the approved `Price not stated` / `মূল্য উল্লেখ করা হয়নি` text. The property detail and property list show the correct placeholder; the picker alone falls back to zero. This is a presentation defect, not a schema/data defect; it did not affect the link write (price stayed `NULL`). Recommend fixing before G2 preview/link testing.
2. **Known localization gap — `Schedule pending`.** The Bengali interface still renders `Schedule pending` in English. Recorded previously; intentionally kept out of G1 database work.
3. **Audit defect — orphan `audit_logs_owner_id_fkey`.** Documented separately; not repaired as part of G1.
4. **Gate refusals** cannot be audited persistently because the failing RPC aborts its transaction. Successful approve/apply/rollback paths are audited.

## 8. Cleanup and preserved state

- Disposable `rems-g1-ui` containers stopped; zero running.
- Disposable app copy `E:\opencode-temp\rems-g1-app` removed; source `node_modules` intact.
- Three disposable volumes preserved (no volume deletion).
- Local DB preserved at `00086` with the original 56/91/3,610/1,280/62/118 counts.
- Local app restarted on `http://localhost:3000` and `/login` returns HTTP 200.
- No remote changes, no import payload, no import writes, no BMR 101/111 import, no historical payment rows.

## 9. Evidence index

```
execution/
  00-preflight-target.txt
  01-preflight-backup-hashes-tree.txt
  02-pre-apply-baseline.txt
  03-post-copy-hashes.txt
  04-apply.log
  05-post-apply-verification.txt
  06-regression-run.log
  09-local-app-dev.log
  10-disposable-app-dev.log
  11-post-smoke-local-state.txt
  12-post-smoke-disposable-state.txt
  13-local-app-dev-restart.log
  13-local-app-dev-restart.snapshot.log
  14-smoke-test-results.csv
  15-evidence-sha256.txt
  16-final-gate-check.txt
  post-apply-g1-results.csv
  post-apply-g1-run.log
  pre-apply-g1-results.csv
  pre-apply-g1-run.log
  browser-local/*.png
  browser-disposable/*.png + SHA256SUMS.txt
```

## 10. Gate status

G1 is complete and verified. **STOPPED.**

G2 remains **not started** and still requires separate final-preview and SHA-256 approval. Open G2 blockers remain: project name approval, BMR 101, BMR 111, and the three cancelled/transferred accounts.
