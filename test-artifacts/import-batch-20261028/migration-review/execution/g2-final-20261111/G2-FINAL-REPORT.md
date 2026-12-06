# G2 final report — account-level booking money + customers-only import

**Database: `g2_final_20261111` (disposable clone). The remote database was never touched. The main batch `import-batch-20261028` was never approved, fully applied, or rolled back and remains `DRAFT`.**

- Run date: 2026-11-13
- Migration under test: `supabase/migrations/00088_import_account_level_booking_amount.sql`
- Migration SHA-256: `8D53B531D761B696CB1129528AD55B16A717D00A089B52A1D4E0A6AC2D99302A`
- Evidence directory: `test-artifacts/import-batch-20261028/migration-review/execution/g2-final-20261111/`
- SQL files: `sql/01`–`sql/10`
- Logs: `logs/01`–`logs/13`
- Machine-readable summary: `verification.json`
- Customer CSVs: `customer-reuse.csv`, `held-customers.csv`
- Before/after counts: `counts.csv`
- File hashes: `checksums.sha256`

## Result

Both blockers are resolved in the disposable environment.

1. BMR 115 carries **one ৳30,000 account-level booking amount** and two plot associations with **no invented per-plot split**. The ledger reports ৳30,000 exactly once.
2. A customers-only apply of the actual 300-record G2 batch imported **exactly 8 customers**, left **5 held customers held**, and created **zero** projects, properties, BMRs, bookings, installments, payments, or allocations. The subsequent normal import path reused the **same 8 customer IDs** with no duplicates.

The main G2 batch is still not approvable as a whole: its project name is unresolved and 5 customer groups remain held. Those are existing source blockers, not regressions from this work.

---

## 1. BMR 115: one booking of ৳30,000, two associations

### Problem

Migration `00087` distributed the printed ৳30,000 across the two linked plots as `15,000 + 15,000`. The arithmetic added up, but the source only establishes one booking amount for the account; it never establishes a split between plots. Splitting it invented a term that is not in the BMR.

### Model in `00088`

| Level | Column | Meaning |
|---|---|---|
| Account | `bmr_accounts.booking_money_amount` | Authoritative booking term when non-null |
| Plot link | `bmr_properties.booking_money_amount` | Optional allocation of that account term; `NULL` = not allocated to this plot |

The two levels are never summed together:

- `bmr_booking_money_payable(bmr_id)` returns the account amount when it is set, otherwise the sum of non-cancelled plot amounts.
- `v_bmr_ledger.booking_money_payable` uses that helper, so reports that read the ledger view cannot count both levels.
- New ledger columns expose the model explicitly: `booking_money_account_amount`, `booking_money_model` (`ACCOUNT` / `PLOT`), `booking_money_allocated`, `booking_money_unallocated`.
- A resolved account-level BMR may have links with `NULL` amounts. This is the explicit representation of “association exists, allocation not agreed”.
- Guards reject mixing the models, plot allocations above the account total, received money above the account total, and active BOOKING allocations above the account cap.
- `edit_bmr_booking_money(...)` is the account-level correction path; `edit_bmr_property_booking_money(...)` remains the per-plot allocation path.
- `apply_import_batch` sets the account amount once for a multi-plot BOOKING and links every plot with `NULL`. Single-plot BOOKINGs keep the legacy plot-level amount.
- `link_plot_to_bmr`, `apply_allocation_plan`, `early_settlement`, `correct_bmr_financials`, and `bmr_accounts_guard` understand the account model.

### Verified BMR 115

| Field | Value |
|---|---|
| BMR id | `3fdc4fdf-57ac-41ae-887e-97437e68eec8` |
| Account booking money | **30,000.00** |
| Ledger rows | **1** |
| Model | `ACCOUNT` |
| Allocated to plots | **0.00** |
| Unallocated account amount (not split to plots) | **30,000.00** |
| Booking money payable | **30,000.00** |
| Total payable | **30,000.00** |

Plot links:

| Link id | Plot | Booking amount | Received | Status |
|---|---|---:|---:|---|
| `0a118085-74ac-4036-b17d-fe61b50c551a` | এ/402 | `NULL` (not allocated) | 0 | ACTIVE |
| `e0930425-4399-477e-acee-a8b4841d28ae` | এ/403 | `NULL` (not allocated) | 0 | ACTIVE |

Double-count check (from `sql/09_verify_final.sql`):

```
ledger_rows = 1
link_rows = 2
null_allocation_links = 2
canonical_payable = 30000.00
allocated_to_links = 0
helper_payable = 30000.00
```

### Aggregate financial-report proof

For the 8 imported BMRs (`105, 107, 113, 114, 115, 126, 127, 147`):

| Calculation | Total |
|---|---:|
| Canonical ledger sum (`v_bmr_ledger.booking_money_payable`) | **145,000.00** |
| Reconstructed sum (account amount once + legacy plot amounts) | **145,000.00** |
| Naive `coalesce(plot, account)` link sum | **175,000.00** |

The naive link join overstates by exactly ৳30,000. This is the double-count the migration prevents. The business export reads `v_bmr_ledger`, so it uses the 145,000 figure, not the naive 175,000 figure.

### Legacy compatibility

| Model | BMRs |
|---|---:|
| `PLOT` (legacy) | 65 |
| `ACCOUNT` (BMR 115) | 1 |
| Legacy BMRs with an account amount outside BMR 115 | **0** |

Single-plot imported BMR 105 remains legacy: account amount `NULL`, plot amount 15,000, model `PLOT`, payable 15,000.

### Rollback-only payment check

Inside a transaction that was rolled back at the end (`sql/03_account_payment_rollback_test.sql`):

| Step | Result |
|---|---|
| Record ৳25,000 BOOKING payment against the account | accepted |
| Ledger after payment | payable 30,000, paid 25,000, remaining 5,000 |
| Record a further ৳6,000 BOOKING payment | rejected: `booking money over-allocated ... (paid 25000.00 of account total 30000.00)` |
| Ledger after rejection | unchanged at paid 25,000 / remaining 5,000 |
| Payment rows after rejection | 1 (25,000) |
| After rollback | BMR 115 back to paid 0, remaining 30,000, schedule source `LEGACY_PENDING` |

This confirms the account total is the cap, not ৳30,000 per plot, and that a failed over-allocation leaves no payment row behind.

### Application integration

- `lib/payments/targets.ts` builds BOOKING targets for both models. Legacy BMRs keep one row per plot. Account-level BMRs build one account target on the record form, anchored to an active plot association, with `available` capped by the account balance. On edit, existing payment rows are rebuilt and spare account balance is distributed so the target rows cannot collectively exceed the account balance.
- The three duplicated target builders were replaced: `app/actions/payment.ts`, `app/(app)/financial/payments/new/page.tsx`, and `app/(app)/financial/payments/[id]/edit/page.tsx` (the edit page passes current per-link allocations).
- BMR overview/properties, the BMR rail, and the property detail page now render `Not allocated` for `NULL` plot amounts and show the account amount/unallocated balance where relevant.
- `lib/supabase/types.ts` reflects nullable booking amounts, the new ledger columns, and nullable `link_plot_to_bmr` amount.
- `npx tsc --noEmit` and `npm run build` both pass.
- `npm run lint` still fails on pre-existing `_tmp_*.cjs` / `tests/*` `require()` violations; none of the files touched here are reported.

---

## 2. Customers-only import of the actual 300-record G2 batch

The actual batch `import-batch-20261028` was used unchanged. No synthetic project was added to it.

### Before → after

| Table | Before | After | Delta |
|---|---:|---:|---:|
| `customers` | 70 | 78 | **+8** |
| `customer_phone_numbers` | 21 | 26 | +5 (expected customer contact rows) |
| `projects` | 15 | 15 | 0 |
| `properties` | 95 | 95 | 0 |
| `bmr_accounts` | 58 | 58 | 0 |
| `bmr_properties` | 42 | 42 | 0 |
| `installments` | 3,610 | 3,610 | 0 |
| `payments` | 183 | 183 | 0 |
| `payment_allocations` | 1,280 | 1,280 | 0 |
| `import_records` | 314 | 314 | 0 |

Run id `3e920eae-879c-41a2-81fb-5f5970887fb8`, mode `APPLY_CUSTOMERS_ONLY`, status `PASSED`:

```json
{"applied_this_run":8,"created_this_run":8,"reused_this_run":0,"held_this_run":0,"imported_total":8}
```

All 8 customer records are `IMPORTED` with origin `CREATED`:

| Import ref | Customer id |
|---|---|
| `PDF-P03-BMR105-CUST` | `9f785e64-0115-46a6-89cc-c49e5b471ab8` |
| `PDF-P05-BMR107-CUST` | `d49569f8-6d6d-4608-a9c8-ca49948ffce4` |
| `PDF-P07-BMR113-CUST` | `4a01083e-41b5-48cc-a321-67e9e6893787` |
| `PDF-P08-BMR114-CUST` | `c2005a81-dbf8-4c76-9822-22abd9fedf00` |
| `PDF-P09-BMR115-CUST` | `a5cc4f21-b4ea-4be8-a975-85e2cc29ec8d` |
| `PDF-P10-BMR126-CUST` | `67ca7f2a-d18a-41db-a1e7-e7866f55f8b7` |
| `PDF-P11-BMR127-CUST` | `1541c4bb-d625-4168-b291-9a5e4987aea9` |
| `PDF-P12-BMR147-CUST` | `032bd43e-d08a-4209-9997-935133dd1669` |

### Held customers stayed held

| Import ref | Status | `updated_at` |
|---|---|---|
| `PDF-P01-BMR101-CUST` | ERROR | `2026-11-10 04:34:20.792645+00` |
| `PDF-P06-BMR111-CUST` | ERROR | `2026-11-10 04:34:20.792645+00` |
| `PDF-P13-BMR315-TMR1908-CUST` | ERROR | `2026-11-10 04:34:20.792645+00` |
| `PDF-P14-BMR155-TMR1912-CUST` | ERROR | `2026-11-10 04:34:20.792645+00` |
| `PDF-P15-BMR1929-CUST` | ERROR | `2026-11-10 04:34:20.792645+00` |

All 5 still carry `record is gated by an unresolved source decision`; none was touched by either apply.

---

## 3. Normal import path reuses the same 8 customers

A derived batch was created **only in the disposable database**:

- Batch id: `g2-derived-normal-20261113-01`
- Source: 204 eligible records copied from `import-batch-20261028`
- Plus one clearly marked synthetic project: `G2 DISPOSABLE SYNTHETIC PROJECT 20261113-01`
- No held/error records copied
- Actual G2 payload unchanged
- Preview: 205 records, hash `442437f8e079ddc73f86d49f48e70f4cc88ad286ba86dd09debe5610c637db04`, **0 blocking errors**

The synthetic project was required only because the actual project name is still unresolved. It exists only in the disposable derived batch. The actual `IMPORT-PROJECT-01` record remains untouched in `ERROR`.

### Reuse proof

| Import ref | Origin in normal path | Same customer id as customers-only |
|---|---|---|
| `PDF-P03-BMR105-CUST` | REUSED | yes |
| `PDF-P05-BMR107-CUST` | REUSED | yes |
| `PDF-P07-BMR113-CUST` | REUSED | yes |
| `PDF-P08-BMR114-CUST` | REUSED | yes |
| `PDF-P09-BMR115-CUST` | REUSED | yes |
| `PDF-P10-BMR126-CUST` | REUSED | yes |
| `PDF-P11-BMR127-CUST` | REUSED | yes |
| `PDF-P12-BMR147-CUST` | REUSED | yes |

Summary: 8 customer records, 8 `REUSED`, 8 identical IDs, 0 mismatches, 0 duplicate customer rows. Re-running `classify_import_customer` on the actual G2 records returns `REUSE` for all 8 with the same IDs.

### Counts during the normal path

| Table | Before | After | Delta |
|---|---:|---:|---:|
| `customers` | 78 | 78 | **0** |
| `customer_phone_numbers` | 26 | 26 | **0** |
| `projects` | 15 | 16 | +1 (synthetic) |
| `properties` | 95 | 104 | +9 |
| `bmr_accounts` | 58 | 66 | +8 |
| `bmr_properties` | 42 | 51 | +9 |
| `installments` | 3,610 | 3,610 | 0 |
| `payments` | 183 | 183 | 0 |
| `payment_allocations` | 1,280 | 1,280 | 0 |

The derived batch ended `IMPORTED` with approval hash `442437f8…7db04`. This is a test batch in the disposable database only.

---

## 4. Safety state

| Check | Result |
|---|---|
| Main batch status | **`DRAFT`** |
| Main batch `approved_by` / `approved_at` / `approved_payload_hash` | all `NULL` |
| Main batch record count | 300 |
| Main batch customer records | 8 `IMPORTED`, 5 `ERROR` |
| Main batch runs | 2 `DRY_RUN` + 1 `APPLY_CUSTOMERS_ONLY` |
| Full `APPLY` / `APPROVE` / `ROLLBACK` runs | **0** |
| Remote database touched | **No** |
| Databases reset | **No** |
| Old evidence deleted/overwritten | **No** |
| `00086` / `00087` modified | **No** |
| Forward migration added | `00088` (recorded in `supabase_migrations.schema_migrations`) |

`00088` was re-run idempotently against the disposable clone (`logs/10_rerun_00088.log`). The only “error” text in that log is PowerShell treating the expected `column ... already exists, skipping` NOTICE on stderr as `NativeCommandError`; the SQL completed without a SQL error.

### Final read-only snapshot (`logs/13_final_safety_check.log`)

```
import-batch-20261028 | DRAFT | approved_by NULL | approved_at NULL | approved_payload_hash NULL
runs: APPLY_CUSTOMERS_ONLY PASSED 1; DRY_RUN FAILED 2; APPLY/APPROVE/ROLLBACK 0
customers 78 | projects 16 | properties 104 | bmr_accounts 66 | bmr_properties 51
installments 3610 | payments 183 | payment_allocations 1280
BMR 115: account 30000.00 | links 2 | NULL links 2 | model ACCOUNT
         payable 30000.00 | paid 0 | remaining 30000.00 | payment rows 0
migration history: 00088 import_account_level_booking_amount
derived test batch g2-derived-normal-20261113-01: IMPORTED (disposable only)
```

This snapshot was taken after every test, including the rollback-only payment check, and matches the pre-test state.

---

## 5. Remaining G2 blockers (not changed here)

- `IMPORT-PROJECT-01` still has no approved project name (decision a).
- 5 customer groups remain held (BMR 101, 111, 315/TMR1908, 155/TMR1912, 1929).
- Corresponding BMR/booking/schedule records remain in `ERROR`.
- Main batch totals: 204 validated, 96 error records.

Stopping here as requested. The main batch has **not** been approved or applied.
