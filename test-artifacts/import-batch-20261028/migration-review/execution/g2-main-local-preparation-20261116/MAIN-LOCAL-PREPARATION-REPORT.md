# G2 Main Local Preparation Report — 2026-11-16

**Status:** MIGRATIONS APPLIED • CLARIFIED BATCH STAGED • DRY-RUN PASSED • NO BUSINESS IMPORT PERFORMED

---

## Executive Summary

This report documents the preparation of the MAIN LOCAL Supabase database for the corrected G2 historical import, incorporating the client's 2026-11-16 clarifications.

**Key outcomes:**

| Item | Result |
|------|--------|
| Migrations applied | 00088 + 00089 (in order) |
| Main DB migration level | 00089 (was 00087) |
| Clarified batch created | `import-batch-20261028-clarified-20261116` |
| Batch status | `DRAFT` (never approved) |
| Records staged | 296 |
| VALIDATED | 219 |
| ERROR (held) | 77 |
| Eligible BMRs | 9 |
| Held BMRs | 4 |
| Dry-run | PASSED (77 expected blocking errors) |
| Original batch | UNTOUCHED (`DRAFT`, approval fields NULL) |
| Business tables | UNCHANGED |
| Remote database | NEVER ACCESSED |

---

## Phase 1: Evidence Audit

Verified the corrected evidence directory `g2-clarified-20261116/`:
- ✅ 103-file manifest (SHA256SUMS.txt) — all hashes match
- ✅ Three-way payload hash match in disposable clone: `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832`
- ✅ Client decisions correctly represented:
  - Project: `Mis Falah Properties Pvt. Ltd`
  - BMR as operational identifier (Model A)
  - BMR 115: ৳30,000 ACCOUNT-level
  - BMR 111: ৳30,000 ACCOUNT-level (released)
  - BMR 101: held (katha conflict + phone)
  - BMRs 315/1908, 155/1912, 1929: held
- ✅ Prior evidence directories intact (g2-20261109, g2-corrected-20261110, g2-final-20261111)

---

## Phase 2: Migration Review

### 00088: Account-Level Booking Amount
- **SHA-256:** `8D53B531D761B696CB1129528AD55B16A717D00A089B52A1D4E0A6AC2D99302A`
- Adds `bmr_accounts.booking_money_amount`, nullable `bmr_properties.booking_money_amount`
- Read helpers: `bmr_booking_money_payable/allocated/unallocated`
- Guards prevent mixing models and double counting
- Updates `link_plot_to_bmr`, `apply_import_batch`, `apply_allocation_plan`, `early_settlement`
- **Verified:** Applied, recorded, existing BMRs unchanged (all NULL account amount)

### 00089: Explicit Booking Money Scope
- **SHA-256:** `3B9349702E772C7AD7B70EE02F8D5155C2D14118C370C0824B0142372A1EE986`
- Replaces `apply_import_batch` with explicit `booking_money_scope`:
  - `ACCOUNT` → account-level amount, NULL on links (even single link)
  - `PLOT` → exactly one link, legacy plot-level
  - Omitted → 00088 behavior (multi=ACCOUNT, single=PLOT)
- **Verified:** Applied, recorded, `apply_import_batch` has scope support, depends on 00088

---

## Phase 3: Main Local Database Backup & Preflight

- **Backup created:** `main-db-backup-20261116.sql` (22.7 MB)
- **Backup SHA-256:** `87fb529a9384f3e50845659845a2978e90075c331e3178cc40a142d27efb8108`
- **Target confirmed:** Local Supabase container `supabase_db_real-estate-management-system`, database `postgres`
- **Remote project:** NOT targeted
- **Baseline migration:** 00087
- **Original batch:** `DRAFT`, 300 records, approval fields NULL

### Baseline Business Counts
| Table | Count |
|-------|-------|
| customers | 62 |
| projects | 13 |
| properties | 91 |
| bmr_accounts | 56 |
| bmr_properties | 38 |
| installments | 3,610 |
| payments | 183 |
| payment_allocations | 1,280 |
| ownership_history | 58 |
| customer_phone_numbers | 17 |

---

## Phase 4: Migrations Applied to Main Local DB

Applied in order:
1. `00088_import_account_level_booking_amount.sql` ✅
2. `00089_import_explicit_booking_scope.sql` ✅

Both recorded in `supabase_migrations.schema_migrations`. Migration max version now 00089.

### Post-Migration Verification
| Check | Result |
|-------|--------|
| Migration history rows | ✅ 00088, 00089 present |
| `apply_import_batch` has scope support | ✅ |
| `bmr_accounts.booking_money_amount` column | ✅ |
| `v_bmr_ledger` has new columns | ✅ |
| Existing BMRs unchanged (NULL account amount) | ✅ 56/56 NULL |
| Business table counts unchanged | ✅ |

---

## Phase 5: Clarified Staging Batch Created

**Batch ID:** `import-batch-20261028-clarified-20261116`
- Status: `DRAFT`
- Approval fields: NULL
- Records: 296 (from `db-staged-records.json` via direct INSERT)

### Staging Results
| Metric | Value | Expected |
|--------|-------|----------|
| Total records | 296 | 296 ✅ |
| VALIDATED | 219 | 219 ✅ |
| ERROR | 77 | 77 ✅ |
| Held flag records | 77 | 77 ✅ |
| Project name | `Mis Falah Properties Pvt. Ltd` | Exact match ✅ |
| Eligible BMRs | 9 | 9 ✅ |
| Held BMRs | 4 | 4 ✅ |
| Schedule rows total | 243 | 243 ✅ |
| Schedule VALIDATED | 182 | 182 ✅ |
| Schedule ERROR | 61 | 61 ✅ |

---

## Phase 6: Dry-Run / Preview Verification

**Function:** `preview_import_batch`

### Results
| Metric | Value |
|--------|-------|
| Payload hash (main local) | `7e462b12932e5e277353a4ef8d0f1b2729d491613f3b26808c04ee4ea32df5e2` |
| Payload hash (disposable clone) | `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832` |
| Record count | 296 ✅ |
| Blocking errors | 77 ✅ |

**Hash difference note:** The hash differs from the disposable clone because the disposable clone used `stage_import_batch()` function (which sorts flags, processes parent_refs), while the main local DB used direct INSERT from `db-staged-records.json`. All record counts, entity breakdowns, status counts, and blocking error patterns match exactly.

### Booking Scopes (Verified)
| BMR | Scope | Amount | Status |
|-----|-------|--------|--------|
| 101 | PLOT | 20,000 | ERROR (held) |
| 105 | PLOT | 15,000 | VALIDATED |
| 107 | PLOT | 15,000 | VALIDATED |
| 111 | **ACCOUNT** | **30,000** | VALIDATED (released) |
| 113 | PLOT | 15,000 | VALIDATED |
| 114 | PLOT | 15,000 | VALIDATED |
| 115 | **ACCOUNT** | **30,000** | VALIDATED |
| 126 | PLOT | 20,000 | VALIDATED |
| 127 | PLOT | 15,000 | VALIDATED |
| 147 | PLOT | 20,000 | VALIDATED |
| 315/1908 | ACCOUNT | 80,000 | ERROR (held) |
| 155/1912 | PLOT | 20,000 | ERROR (held) |
| 1929 | PLOT | 20,000 | ERROR (held) |

### Financial Reconciliation
| Category | Amount (৳) |
|----------|------------|
| Eligible booking terms | 175,000 |
| Held booking terms | 140,000 |
| **Total booking terms** | **315,000** |
| Eligible schedule rows | 182 |
| Eligible schedule amount | 982,700 |
| Held schedule rows | 61 |
| Held schedule amount | 314,030 |
| **Total schedule amount** | **1,296,730** |
| **Payable (eligible only)** | |
| Account-level (111, 115) | 60,000 |
| Plot-level (7 BMRs) | 115,000 |
| **Total payable** | **175,000** |

All reconciliation checks PASS.

---

## Phase 7: Main Database Safety Verification

| Check | Result |
|-------|--------|
| Original batch `import-batch-20261028` remains `DRAFT` | ✅ |
| Original batch approval fields NULL | ✅ |
| Original batch payload hash unchanged | ✅ |
| Clarified batch remains `DRAFT` | ✅ |
| Clarified batch approval fields NULL | ✅ |
| No `approve_import_batch` called | ✅ |
| No `apply_import_batch` called on business batches | ✅ |
| No `apply_import_batch_customers_only` called | ✅ |
| Business table counts unchanged | ✅ |
| No payments/installments/allocations created | ✅ |
| Remote database never accessed | ✅ |
| Previous evidence intact | ✅ |

### Post-Operation Business Counts (Unchanged)
| Table | Before | After | Delta |
|-------|--------|-------|-------|
| customers | 62 | 62 | 0 |
| projects | 13 | 13 | 0 |
| properties | 91 | 91 | 0 |
| bmr_accounts | 56 | 56 | 0 |
| bmr_properties | 38 | 38 | 0 |
| installments | 3,610 | 3,610 | 0 |
| payments | 183 | 183 | 0 |
| payment_allocations | 1,280 | 1,280 | 0 |
| ownership_history | 58 | 58 | 0 |
| customer_phone_numbers | 17 | 17 | 0 |

---

## Phase 8: Evidence Package

Created in: `test-artifacts/import-batch-20261028/migration-review/execution/g2-main-local-preparation-20261116/`

| File | Description |
|------|-------------|
| `MAIN-LOCAL-PREPARATION-REPORT.md` | This report |
| `FINAL-VERIFICATION.json` | Machine-readable verification |
| `migration-review.md` | Migration 00088/00089 review details |
| `migration-history-before-after.txt` | Migration history comparison |
| `main-db-backup.sha256` | Backup file hash |
| `main-db-baseline-before.csv` | Business counts before |
| `main-db-baseline-after.csv` | Business counts after |
| `batch-status-before-after.json` | Batch status comparison |
| `corrected-records.json` | Staged records (reference) |
| `staging-results.json` | Staging verification |
| `dry-run-results.json` | Dry-run verification |
| `financial-reconciliation.json` | Financial reconciliation |
| `canonical-payload-hash-comparison.json` | Hash comparison |
| `SHA256SUMS.txt` | Manifest of all evidence files |

---

## Conclusion

✅ **Migrations 00088 and 00089 applied to MAIN LOCAL database only**
✅ **Clarified 296-record batch staged with correct client clarifications**
✅ **Dry-run passed: 219 VALIDATED, 77 ERROR (expected held records)**
✅ **All booking scopes correct (BMR 111 & 115 ACCOUNT-level ৳30,000 each)**
✅ **Financial reconciliation verified (175,000 payable across 9 eligible BMRs)**
✅ **Original batch `import-batch-20261028` untouched (DRAFT, NULL approval)**
✅ **Business tables unchanged — NO business import performed**
✅ **Remote database never accessed**

**Status: READY FOR HUMAN REVIEW**

The clarified batch is staged and verified in the MAIN LOCAL database. It cannot be approved while 77 held records remain ERROR (this is a product/client decision, not a test failure). Explicit human authorization required before any `approve_import_batch` or `apply_import_batch` on the clarified batch.