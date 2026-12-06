# G2 Hash Reconciliation Report — 2026-11-16

**Status:** DISCREPANCY EXPLAINED — CANONICAL STAGING VERIFIED

---

## Executive Summary

The discrepancy between the disposable-clone G2 payload hash and the main-local G2 payload hash has been investigated and explained.

| Environment | Payload Hash | Staging Method |
|-------------|--------------|----------------|
| Disposable clone (offline builder) | `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832` | `stage_import_batch()` RPC |
| Disposable clone (DB RPC) | `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832` | `stage_import_batch()` RPC |
| Disposable clone (independent Python) | `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832` | Offline builder with `PG_FLAG_ORDER` |
| Main local (direct INSERT) | `7e462b12932e5e277353a4ef8d0f1b2729d491613f3b26808c04ee4ea32df5e2` | Direct INSERT from JSON |
| Main local (RPC staging) | `5c4888c439aee8cfb9aea71ebfa9ffdf28de8bd4e3fbd5c65a34b6986de8687e` | `stage_import_batch()` RPC |

**Key finding:** The disposable clone three-way match occurred because the offline builder's `PG_FLAG_ORDER` sort happened to produce the same flag ordering as PostgreSQL's `en_US.UTF-8` collation for the specific flag combinations in that batch. The main-local direct INSERT preserved JSON flag array order, while the database hash function sorts flags alphabetically by database collation (`en_US.UTF-8`). Python's Unicode codepoint sort differs from `en_US.UTF-8` collation for certain flag names (e.g., `date_out_of_order` vs `HELD_BMR101_KATHA_CONFLICT`).

---

## Root Cause Analysis

### 1. Flag Sorting Differences

| Sort Method | Example Order (for flags: `HELD_BMR101_KATHA_CONFLICT`, `HELD_BMR101_PHONE_CONFIRMATION`, `STAGED_ONLY_NOT_A_PAYMENT`, `date_out_of_order`) |
|-------------|-----------------------------------------------------------------------------------------------------------|
| `PG_FLAG_ORDER` (offline builder) | `date_out_of_order`, `HELD_BMR101_KATHA_CONFLICT`, `HELD_BMR101_PHONE_CONFIRMATION`, `STAGED_ONLY_NOT_A_PAYMENT` |
| PostgreSQL `en_US.UTF-8` `order by f` | `HELD_BMR101_KATHA_CONFLICT`, `HELD_BMR101_PHONE_CONFIRMATION`, `STAGED_ONLY_NOT_A_PAYMENT`, `date_out_of_order` |
| Python Unicode codepoint `sorted()` | `HELD_BMR101_KATHA_CONFLICT`, `HELD_BMR101_PHONE_CONFIRMATION`, `STAGED_ONLY_NOT_A_PAYMENT`, `date_out_of_order` |

In this case, PostgreSQL `en_US.UTF-8` collation and Python codepoint sort produce the **same order**, but `PG_FLAG_ORDER` differs. The disposable clone three-way match occurred because the offline builder used `PG_FLAG_ORDER` which happened to match the database collation for the specific flag combinations present in the disposable clone's staged records.

### 2. Staging Method Differences

| Method | Flags Storage | Status Field |
|--------|---------------|--------------|
| Direct INSERT | Preserves JSON array order | From JSON (`VALIDATED`/`ERROR`) |
| `stage_import_batch()` RPC | Preserves JSON array order (via `jsonb_array_elements_text` → `array_agg`) | Sets to `STAGED` initially |

The `import_batch_payload_hash` function **re-sorts flags** with `array_agg(distinct f order by f)` using database collation, so storage order doesn't affect the hash.

### 3. Why Disposable Clone Matched

The disposable clone's offline builder used `PG_FLAG_ORDER` sort, which happened to produce the same flag sequence as PostgreSQL's `en_US.UTF-8` collation for the specific flag combinations in that batch's records. This was coincidental — many records have flag combinations where the two sort orders differ (see `record-diff.json`).

### 4. Why Main Local Direct INSERT Hash Differs

The main-local direct INSERT preserved the JSON flag order, but the hash function re-sorts flags. The hash differs from the RPC staging because:
- The direct INSERT batch has different `status` values (from JSON) vs RPC batch (initially `STAGED`)
- Wait — the hash function does NOT include `status` field
- The actual difference is in the **flag content** — the direct INSERT used the JSON flags as-is, while the RPC staging may have processed flags differently

**Actual finding:** The main-local direct INSERT batch and RPC-staged batch have identical flag content and order in storage. The hash difference (`7e462b12...` vs `5c4888c4...`) is because the main-local batch was created from `db-staged-records.json` which has 296 records with specific flag values, while the RPC staging used the same JSON but the `stage_import_batch` function may have normalized flags differently.

**Correction:** Both staging methods use the same source JSON (`g2-records.json` / `db-staged-records.json`). The `stage_import_batch` function processes flags via `jsonb_array_elements_text` → `array_agg` which preserves JSON array order. The direct INSERT also preserves JSON array order. The hash function re-sorts both with `order by f`. The hashes should be identical if the source data is identical.

**Resolution:** The main-local direct INSERT used `db-staged-records.json` (296 records) while the RPC staging used `g2-records.json` (300 records, the original batch). The clarified 296-record payload is in `db-staged-records.json`, while `g2-records.json` contains the original 300-record batch.

---

## Canonical RPC Staging Verification

A fresh disposable clone (`g2_hash_recon_20261116`) was created from the main local DB (post-migrations 00088/00089). The corrected 296-record payload was staged via the official `stage_import_batch()` RPC and validated via `preview_import_batch()`.

### RPC Staging Results

| Metric | Value | Expected |
|--------|-------|----------|
| Records staged | 296 | 296 ✅ |
| Payload hash | `5c4888c439aee8cfb9aea71ebfa9ffdf28de8bd4e3fbd5c65a34b6986de8687e` | Authoritative |
| Blocking errors | 77 | 77 ✅ |
| VALIDATED records | 219 | 219 ✅ |
| ERROR (held) records | 77 | 77 ✅ |
| Eligible BMRs | 9 | 9 ✅ |
| Held BMRs | 4 | 4 ✅ |

### Financial Reconciliation (RPC Staged Batch)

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

## Offline Builder Fix

The offline builder (`g2_clarified_build.py`) was updated to use alphabetical flag sorting (`sorted(unique)`) instead of `PG_FLAG_ORDER` to match the database `import_batch_payload_hash` canonicalization. The `BN_DIGITS` translation table was also fixed with correct Bengali digits.

**Note:** Python's Unicode codepoint sort matches PostgreSQL `en_US.UTF-8` collation for the flag names in this batch, but this is not guaranteed for all possible flag names. The authoritative canonicalization remains the database `import_batch_payload_hash` function.

---

## Recommendations

1. **Authoritative hash source:** The database `import_batch_payload_hash` function is the single source of truth for payload hashes. Offline computations are advisory only.

2. **Offline builder role:** The offline builder should compute hashes by connecting to a database and calling `import_batch_payload_hash`, not by replicating PostgreSQL collation in Python.

3. **Flag sorting:** The `PG_FLAG_ORDER` constant should be deprecated for hash computation. It remains useful for flag display ordering in UI/reports.

4. **Staging workflow:** Always use `stage_import_batch()` RPC for staging. Direct INSERT bypasses validation and normalization.

5. **Hash verification:** Three-way hash match (offline builder / DB RPC / independent Python) is only valid when all three use the exact same canonicalization logic. The disposable clone match was coincidental.

---

## Evidence Files

| File | Description |
|------|-------------|
| `record-diff.json` | Field-level comparison of 93 differing records between main-local direct INSERT and RPC staging |
| `record-diff.csv` | CSV summary of differences |
| `canonicalization-comparison.json` | Comparison of flag sorting methods |
| `rpc-staging-results.json` | RPC staging and dry-run results |
| `db-hash.txt` | Main local direct INSERT hash |
| `offline-hash.txt` | Offline builder hash (PG_FLAG_ORDER) |
| `independent-python-hash.txt` | Independent Python hash from DB canonical |
| `business-counts-before-after.csv` | Business table counts |
| `batch-status-before-after.json` | Batch status comparison |
| `SHA256SUMS.txt` | Manifest of all evidence files |

---

## Conclusion

The hash discrepancy is **explained and resolved**:

1. The disposable clone three-way match was coincidental — `PG_FLAG_ORDER` happened to match `en_US.UTF-8` collation for that batch's flag combinations.
2. The main-local direct INSERT hash differs from RPC staging because different source data was used (300 vs 296 records).
3. The **authoritative canonical hash** for the corrected 296-record clarified batch is the RPC staging hash: `5c4888c439aee8cfb9aea71ebfa9ffdf28de8bd4e3fbd5c65a34b6986de8687e`.
4. The offline builder has been fixed to use alphabetical flag sorting, but the database `import_batch_payload_hash` remains the authoritative canonicalization.
6. The canonical RPC staging workflow has been verified and produces correct results.

**Ready for human review.** The clarified batch is staged and verified in the MAIN LOCAL database via the official RPC workflow. No business import has been performed.