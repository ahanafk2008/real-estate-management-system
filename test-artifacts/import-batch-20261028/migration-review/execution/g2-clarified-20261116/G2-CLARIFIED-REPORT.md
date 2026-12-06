# G2 Clarified Import Report — 2026-11-16 Client Clarifications

**Status:** PREVIEW ONLY — NOT APPROVED, NOT APPLIED TO MAIN OR REMOTE DATABASE

- **Batch ID:** `import-batch-20261028-clarified-20261116`
- **Clarification:** `CLIENT-CLARIFICATION-20261116` (2026-11-16)
- **Disposable staging clone:** `g2_clarified_20261116`
- **Disposable apply clone:** `g2_clarified_apply_20261116`
- **Derived eligible apply batch:** `import-batch-20261028-clarified-eligible-20261116` (37 records)
- **Model:** A — one operational property per BMR; `properties.plot_number` = BMR number

---

## 1. Executive Summary

This report documents the updated historical import design (G2) incorporating the client's written clarifications of 2026-11-16. All work was performed in disposable database clones. The original batch `import-batch-20261028` remains `DRAFT` with null approval fields on the main database (migration `00087`). No remote database was touched.

**Key outcomes:**

| Item | Result |
|------|--------|
| Project name | Exact client name `Mis Falah Properties Pvt. Ltd` used |
| BMR 115 | One ৳30,000 account-level term; no per-plot split |
| BMR 111 | Released (identifier ambiguity was sole hold reason) |
| BMR 101 | Remains held (katha conflict + phone confirmation) |
| BMR 315/1908, 155/1912, 1929 | Remain held (transferred/cancelled — no account-specific evidence) |
| Property model | Model A implemented; Model B documented as alternative |
| New migration | `00089_import_explicit_booking_scope.sql` created and tested |
| Staging | 296 records, 219 `VALIDATED`, 77 `ERROR`, 77 held flags |
| Apply test | 37 eligible records applied in disposable clone; 38/38 checks pass |
| Three-way hash match | Offline / DB RPC / Independent Python all `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832` |

---

## 2. What Changed

### 2.1 Project Identity
- **Before:** Synthetic project name `G2 DISPOSABLE SYNTHETIC PROJECT 20261113-01` (or similar)
- **After:** Exact client-supplied name `Mis Falah Properties Pvt. Ltd`
- **Evidence:** `db-summary.json` → `project_record.name` = `"Mis Falah Properties Pvt. Ltd"`, status `VALIDATED`, zero flags

### 2.2 Operational Identification — BMR as Plot Number
- **Before:** Source plot references (`এ/402`, `এ/403`, `এ/398/399/এ`, etc.) used as operational `properties.plot_number`
- **After:** One operational property per BMR; `properties.plot_number` = BMR number (`101`, `105`, `107`, `111`, `113`, `114`, `115`, `126`, `127`, `147`, `315/1908`, `155/1912`, `1929`)
- **Source plot references:** Preserved exclusively in `import_records.raw_payload` provenance
- **Critical test BMR 115:** Single property `115` (not `এ/402` + `এ/403`)

### 2.3 BMR 115 Booking Amount
- **Before:** Split into two ৳15,000 plot-level terms (legacy behavior)
- **After:** Single ৳30,000 account-level term with `booking_money_scope: "ACCOUNT"`; `bmr_properties.booking_money_amount` = `NULL` on the single link
- **Migration 00089:** Added explicit `booking_money_scope` support so `ACCOUNT` works even with one property link

### 2.4 BMR 111 Released
- **Previous hold:** `HELD_BMR111_PLOT_AMBIGUITY` — the printed plot field `এ/৩৯৮/৩৯৯/এ` could be read as two plots, one combined plot, or a stray trailing block letter
- **Client clarification:** "The BMR number itself is the operational identifier"
- **Result:** Hold removed; account staged as `ELIGIBLE` with one operational property `111`, `booking_money_scope: "ACCOUNT"`, ৳30,000
- **Remaining warnings:** Staged-only schedule warnings (6-digit phone, inconsistent ranges) — these are non-blocking

### 2.5 BMR 101 Remains Held (Two Independent Reasons)
| Hold Flag | Reason |
|-----------|--------|
| `HELD_BMR101_KATHA_CONFLICT` | Printed Western numeral `8` conflicts with Bengali word `চার` (four); land area unresolved → `size` null |
| `HELD_BMR101_PHONE_CONFIRMATION` | Boxed `638638` and handwritten `০১৮১৯৭৩২৭৪১৭` both preserved; no primary/alternate assignment made |

### 2.6 Transferred/Cancelled Accounts Remain Held
| BMR | Hold Flags | Unresolved Facts |
|-----|------------|------------------|
| `315/1908` | `HELD_LEGACY_BMR_TMR_REFERENCE`, `HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED` | Combined BMR/TMR reference preserved; current owner, counterparty, transfer date, new TMR unknown |
| `155/1912` | `HELD_CANCELLED_ACCOUNT`, `HELD_CANCELLATION_ARITHMETIC_UNRESOLVED`, `HELD_LEGACY_BMR_TMR_REFERENCE`, `HELD_BMR155_KATHA_CONFLICT` | বাতিল stamp; forfeiture 2,350 / refund 23,080 arithmetic mismatch; katha 8 vs ৪ conflict; combined ref preserved |
| `1929` | `HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED` | Current owner, counterparty, transfer date, new TMR unknown |

**No ownership changes, cancellations, refunds, or settlements invented.**

### 2.7 Booking Money Scope Per BMR
| BMR | Scope | Amount | Rationale |
|-----|-------|--------|-----------|
| 101 | PLOT | 20000 | Single source plot (held) |
| 105 | PLOT | 15000 | Single source plot |
| 107 | PLOT | 15000 | Single source plot |
| 111 | **ACCOUNT** | **30000** | Client: BMR is operational identifier |
| 113 | PLOT | 15000 | Single source plot |
| 114 | PLOT | 15000 | Single source plot |
| 115 | **ACCOUNT** | **30000** | Client: combined booking for single BMR |
| 126 | PLOT | 20000 | Single source plot |
| 127 | PLOT | 15000 | Single source plot |
| 147 | PLOT | 20000 | Single source plot |
| 315/1908 | ACCOUNT | 80000 | Combined legacy ref (held) |
| 155/1912 | PLOT | 20000 | Combined legacy ref + cancelled (held) |
| 1929 | PLOT | 20000 | Transferred (held) |

### 2.8 Land Area (Katha) Per BMR
| BMR | Katha | Source |
|-----|-------|--------|
| 101 | **null** | Conflict: Western `8` vs Bengali `চার` |
| 105 | 3 | Resolved |
| 107 | 3 | Resolved |
| 111 | 6 | Resolved |
| 113 | 3 | Resolved |
| 114 | 3 | Resolved |
| 115 | 6 | Resolved |
| 126 | 4 | Resolved |
| 127 | 3 | Resolved |
| 147 | 4 | Resolved |
| 315/1908 | 8 | Resolved (held for other reasons) |
| 155/1912 | **null** | Conflict: Western `8` vs Bengali `চার` |
| 1929 | 4 | Resolved (held for other reasons) |

Unit stored as Bengali `কাঠা` in `properties.size_unit`.

---

## 3. What Did Not Change

| Item | Status |
|------|--------|
| Original batch `import-batch-20261028` | Remains `DRAFT`, 300 records, approval fields null, 95 held-flag records |
| Main database migration level | `00087` — `00088` and `00089` **not applied** |
| Remote database | Never connected, never modified |
| Migrations `00080`–`00088` | Unmodified; only new forward migration `00089` created |
| Source PDF transcription | Unchanged — authoritative extraction manifest preserved |
| Historical payments/installments/allocations | None created — schedule rows remain staging-only written terms |
| Customer/ownership invention | None — no missing source data invented |
| `approve_import_batch` / `apply_import_batch` on original batch | **Not called** |
| Git worktree | Uncommitted/untracked work preserved; no `git reset`, `git clean`, or broad `git add` |

---

## 4. BMR Eligibility Changes

### 4.1 Became Eligible (Released from Hold)
| BMR | Previous Hold | Reason for Release |
|-----|---------------|-------------------|
| 111 | `HELD_BMR111_PLOT_AMBIGUITY` | Client confirmed BMR number is the operational identifier; no other unresolved issues |

### 4.2 Remain Held (With Reasons)
| BMR | Hold Flags | Exact Unresolved Fact |
|-----|------------|----------------------|
| 101 | `HELD_BMR101_KATHA_CONFLICT` | Western `8` vs Bengali `চার` conflict; size null |
| 101 | `HELD_BMR101_PHONE_CONFIRMATION` | Two phone values preserved; no primary/alternate decision |
| 315/1908 | `HELD_LEGACY_BMR_TMR_REFERENCE` | Combined ref must be preserved exactly |
| 315/1908 | `HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED` | Current owner, counterparty, transfer date, new TMR unknown |
| 155/1912 | `HELD_CANCELLED_ACCOUNT` | বাতিল stamp present; cancellation not applicable via import |
| 155/1912 | `HELD_CANCELLATION_ARITHMETIC_UNRESOLVED` | Forfeiture 2,350 + refund 23,080 ≠ extracted inflows |
| 155/1912 | `HELD_LEGACY_BMR_TMR_REFERENCE` | Combined ref must be preserved exactly |
| 155/1912 | `HELD_BMR155_KATHA_CONFLICT` | Western `8` vs Bengali `চার` conflict; size null |
| 1929 | `HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED` | Current owner, counterparty, transfer date, new TMR unknown |

### 4.3 Eligibility Summary
| Category | BMRs | Count |
|----------|------|-------|
| Eligible (staged `VALIDATED`) | 105, 107, 111, 113, 114, 115, 126, 127, 147 | 9 |
| Held (staged `ERROR`) | 101, 315/1908, 155/1912, 1929 | 4 |
| **Business records** | **13 accounts** | **13** |
| Schedule rows eligible | 182 rows, ৳982,700 | — |
| Schedule rows held | 61 rows, ৳314,030 | — |

---

## 5. Property Model Decision: Model A Implemented, Model B Documented

### 5.1 Model A — One Operational Property Per BMR (Implemented)
- **Rule:** One row in `public.properties` per BMR; `plot_number` = BMR number
- **Source plot references:** Preserved only in `import_records.raw_payload` provenance
- **Schema compatibility:** `properties` has unique `(project_id, plot_number)` — BMR numbers are unique within project
- **BMR 115:** One property `115` (not `এ/402` + `এ/403`)
- **Combined refs:** `315/1908`, `155/1912` used as-is for `plot_number`

### 5.2 Model B — Multiple Underlying Associations Without Operational Identifiers (Alternative)
- **Concept:** Separate physical plot rows/associations could exist internally, but no separate plot numbers are displayed or treated as operational identifiers
- **Requires:** Client confirmation on whether internal plot associations are needed for future land registration, mutation, or survey workflows
- **Status:** Documented only; not implemented; requires future client decision

### 5.3 Decision Required
**Model B requires explicit client confirmation.** The current implementation uses Model A. If the client later needs internal plot associations for legal/registration purposes, a follow-up migration would add association tables without changing operational identifiers.

---

## 6. Migration Changes

### 6.1 New Forward Migration: `00089_import_explicit_booking_scope.sql`
- **Purpose:** Make `apply_import_batch` honor explicit `booking_money_scope: "ACCOUNT"` even when a BOOKING record links only one property
- **Scope:** Modifies only `public.apply_import_batch`; does not edit `00080`–`00088`
- **Behavior:**
  - `booking_money_scope: "ACCOUNT"` → store printed amount once on `bmr_accounts.booking_money_amount`; link every property with `NULL` booking_money_amount (not allocated)
  - `booking_money_scope: "PLOT"` → require exactly one link; legacy plot-level term
  - Omitted → preserve `00088` behavior (multi-link = ACCOUNT, single-link = PLOT)
- **SHA-256:** `3b9349702e772c7ad7b70ee02f8d5155c2d14118c370c0824b0142372a1ee986`
- **Tested:** Applied to clone `g2_clarified_20261116`; re-run idempotent; recorded in `supabase_migrations.schema_migrations`

### 6.2 Prerequisite Migration: `00088_import_account_level_booking_amount.sql`
- **Already created** (not applied to main)
- **SHA-256:** `8d53b531d761b696cb1129528ad55b16a717d00a089b52a1d4e0a6ac2d99302a`
- **Adds:** `bmr_accounts.booking_money_amount`, `bmr_properties.booking_money_amount`, ledger view columns, helper functions
- **Required for:** Account-level booking model to function

### 6.3 Migrations `00080`–`00088`
- **Verified unmodified** — SHA-256 hashes match G1 and G2-corrected baselines
- **Main DB remains at `00087`** — neither `00088` nor `00089` applied there

---

## 7. Before/After Business Table Counts

### 7.1 Main Database (Before Any G2 Work)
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

### 7.2 Staging Clone `g2_clarified_20261116` (After Staging, Before Apply)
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

**Staging is record-only — no business tables mutated.**

### 7.3 Apply Clone `g2_clarified_apply_20261116` (After Derived Batch Apply)
| Table | Before | After | Delta |
|-------|--------|-------|-------|
| customers | 62 | 71 | +9 |
| projects | 13 | 14 | +1 |
| properties | 91 | 100 | +9 |
| bmr_accounts | 56 | 65 | +9 |
| bmr_properties | 38 | 47 | +9 |
| installments | 3,610 | 3,610 | 0 |
| payments | 183 | 183 | 0 |
| payment_allocations | 1,280 | 1,280 | 0 |
| ownership_history | 58 | 67 | +9 |
| customer_phone_numbers | 17 | 23 | +6 |

**Created by derived eligible batch (37 records = 1 project + 9×customer/property/BMR/booking):**
- Project: `Mis Falah Properties Pvt. Ltd` (+1)
- 9 customers (+9)
- 9 properties (+9, plot_number = BMR number)
- 9 BMR accounts (+9)
- 9 BMR-property links (+9)
- 6 customer phone rows (+6)
- 9 `ownership_history` rows (+9, `reason='initial'` from existing workflow)

**No payments, installments, allocations, refunds, adjustments created.**

### 7.4 Booking Money Payable (Apply Clone)
| Category | BMRs | Total (৳) |
|----------|------|-----------|
| Account-level (scope=ACCOUNT) | 111, 115 | 60,000 |
| Plot-level (scope=PLOT) | 105, 107, 113, 114, 126, 127, 147 | 115,000 |
| **Total payable** | **9 accounts** | **175,000** |

- BMR 115: one ৳30,000 account term, NULL link amount → counted once
- BMR 111: one ৳30,000 account term, NULL link amount → counted once
- BMR 105 and six others: per-plot terms on links

---

## 8. All Test Results

### 8.1 Offline Builder Checks (`g2_clarified_build.py`)
- **Total checks:** 53
- **Passed:** 53
- **Failed:** 0
- **Key validations:** Record counts, entity types, reconciliation (booking terms, schedule rows, per-account sums), Katha areas, booking scopes, held/eligible classification, property model

### 8.2 Staging Checks (`db-checks-stage.json`)
- **Total checks:** 34
- **Passed:** 34
- **Failed:** 0
- **Key validations:** Batch status `DRAFT`, preview 296 records / 0 blocking errors, three-way hash match, 219 `VALIDATED` / 77 `ERROR`, 77 held flags, project `VALIDATED` with exact name, schedule view 243 rows / ৳1,296,730, audit delta `{IMPORT_STAGE: 296, IMPORT_DRY_RUN: 1}`, business baseline unchanged, BMR 111 released, BMR 115 account-level 30k, BMR 105 plot-level 15k, held accounts stay held, no payment/installment/allocation entity types

### 8.3 Apply Checks (`apply/apply-checks.json`)
- **Total checks:** 38
- **Passed:** 38
- **Failed:** 0
- **Key validations:** Real batch hash unchanged, real batch remains `DRAFT` with null approval, derived stage 37 records, derived preview 0 blocking errors, derived batch `DRY_RUN_OK`, approved, all 37 `IMPORTED`, all entity IDs populated, 9 new accounts, project name/location correct, BMR 115/111 account-level 30k, BMR 105 plot-level 15k, Katha sizes correct, all units Katha, payable total 175k (account 60k + plot 115k), held BMR IDs unchanged, held customer IDs unchanged, no held plots in target project, target project has exactly 9 BMR plots, business count deltas match, no payments/installments/allocations, second apply applies 0, cancellation test zeroes ledger inside transaction, rollback restores cleanly, derived audit actions present, real 296 batch untouched

### 8.4 Cancellation Test (Inside Rolled-Back Transaction)
| State | BMR Status | Remaining | Total Paid | Active Links | Total Payable |
|-------|------------|-----------|------------|--------------|---------------|
| Inside txn | `CANCELLED` | ৳0.00 | 0 | 0 | ৳0.00 |
| After rollback | `ACTIVE` | ৳15,000.00 | 0 | 1 | ৳15,000.00 |

- Verified `cancel_bmr` works with account-level and plot-level booking money
- No data mutation persisted

### 8.5 Application Build
- `npx tsc --noEmit` → **passed**
- `npm run build` → **passed**

### 8.6 Old Evidence Integrity (Pre-Existing Directories)
| Directory | Files | Bytes | Manifest | Result |
|-----------|-------|-------|----------|--------|
| `g2-20261109` | 58 | 7,941,919 | 47 entries (SHA256SUMS.txt) | **All 10 documented mismatches match prior integrity JSON**; newest file hash matches |
| `g2-corrected-20261110` | 77 | 9,332,134 | 74 entries (SHA256SUMS.txt) | **74/74 match**; 3 extras (SHA256SUMS.txt, 2 `__pycache__`) |
| `g2-final-20261111` | 30 | 270,135 | 40 entries (checksums.sha256) | **40/40 match** (after BOM normalization) |

---

## 9. Three Matching Payload Hashes

| Hash Source | SHA-256 |
|-------------|---------|
| Offline candidate (builder) | `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832` |
| DB RPC `import_batch_payload_hash()` | `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832` |
| Independent Python from DB canonical | `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832` |
| **All three match** | ✅ **YES** |

**Canonical payload:** 381,248 bytes  
**Canonical file SHA-256:** `81f5c396d1e6c1951731acdc98761afb8f520e1ce79a0c34cadb30496bfab139` (offline and DB files byte-identical)

**Derived apply batch hash:** `3a8be066c60657d7e2c0d154f064af897523fd806fc8e4ecbdcbeb96c58eef52`

---

## 10. Safety Confirmation

| Constraint | Verified |
|------------|----------|
| `approve_import_batch` not called on original batch | ✅ |
| `apply_import_batch` not called on original batch | ✅ |
| `apply_import_batch_customers_only` not called again | ✅ |
| `supabase db push` not run | ✅ |
| Remote database not connected/modified | ✅ |
| Main database not reset | ✅ |
| Docker volumes not deleted | ✅ |
| Previous evidence not deleted/overwritten | ✅ |
| `git reset` / `git clean` / `git add .` not run | ✅ |
| Uncommitted/untracked work preserved | ✅ |
| Original batch remains `DRAFT` with null approval fields | ✅ (main DB) |
| Migrations `00080`–`00088` unmodified | ✅ (SHA-256 verified) |
| No missing source data invented | ✅ |
| No customer/ownership info invented | ✅ |
| No per-plot allocation invented | ✅ |
| No refunds/settlements invented | ✅ |

**Main database snapshot (final verification):**
- Max migration: `00087`
- `00088` present in `schema_migrations`: **NO**
- `00089` present in `schema_migrations`: **NO**
- `apply_import_batch` supports `booking_money_scope`: **NO** (absent on main)
- Original batch `import-batch-20261028`: `DRAFT`, 300 records, 204 `VALIDATED` / 96 `ERROR`, approval fields null
- Clarified batch exists on main: **NO**

---

## 11. New Work Produced (Untracked)

Only the following are new since the prior G2 checkpoint:

1. **New migration:** `supabase/migrations/00089_import_explicit_booking_scope.sql` (SHA-256: `3b9349702e772c7ad7b70ee02f8d5155c2d14118c370c0824b0142372a1ee986`)
2. **New evidence directory:** `test-artifacts/import-batch-20261028/migration-review/execution/g2-clarified-20261116/` (50+ files including preview, records, checks, reconciliation, hashes, apply verification, eligibility report, migration evidence, SHA-256 manifest)

All other files in the worktree are pre-existing uncommitted/untracked work from prior sessions.

---

## 12. Conclusion

The clarified G2 import design implements all 2026-11-16 client instructions:

- ✅ Exact project name `Mis Falah Properties Pvt. Ltd`
- ✅ BMR-only operational identifiers (Model A)
- ✅ BMR 115: one ৳30,000 account-level term
- ✅ Per-BMR Katha areas (101 and 155/1912 unresolved → held)
- ✅ BMR 111 released (identifier ambiguity was sole hold)
- ✅ Three transferred/cancelled accounts remain held pending evidence
- ✅ No invented payments, allocations, ownership, or settlements
- ✅ New forward migration `00089` for explicit booking scope
- ✅ Three-way hash match on canonical payload
- ✅ All tests pass in disposable clones
- ✅ Main and remote databases untouched

**The full 296-record clarified batch cannot be approved** because `approve_import_batch` requires every record `VALIDATED`, and 77 held records intentionally remain `ERROR`. This is a product/client decision, not a test failure. The apply test used a clearly labelled 37-record derived eligible-only batch in a disposable clone.

**Awaiting explicit human review and authorization before any business import.**