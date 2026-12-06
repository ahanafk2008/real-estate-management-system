# G2 corrected evidence index

**Batch: `import-batch-20261028` — status `DRAFT`. Nothing in this directory was approved or applied.**

This directory is the separate corrected evidence set requested after the original `g2-20261109` submission. It re-stages the corrected payload, independently verifies the authoritative hash, tests customer identity handling and multi-plot bookings on a disposable database, and records the forward migration.

## 1. Corrected result at a glance

| Item | Result |
|---|---|
| Corrected authoritative DB hash | `fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a` |
| Independent Python hash from DB canonical text | `fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a` |
| Corrected offline candidate hash | `fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a` |
| Canonical payload bytes | 369,534 |
| Corrected canonical file SHA-256 | `4bbc2fb395a41d76f7f1724d2046255bd508437fafd2b7ab551ac84dd53d7f63` |
| Old staged hash | `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa` |
| Batch status | `DRAFT` |
| Approval fields | `approved_by`, `approved_at`, `approved_payload_hash` all `null` |
| Records | 300 total; 204 `VALIDATED`, 96 `ERROR` |
| Migration | `00087_import_identity_and_booking_safety` applied locally; `00086` untouched |
| DB checks | 41/41 passed |
| Offline checks | 48/48 passed |
| Disposable apply tests | 50/50 passed |

The corrected DB evidence files `db-hash.txt`, `db-preview.json`, and `db-checks.json` all show `fab5007a...`. The old `02584f53...` value appears here only as the explicit "old hash" field used to prove the delta.

## 2. Preview and payload

| File | Purpose |
|---|---|
| `G2-PREVIEW-REPORT.md` | Human-readable corrected G2 preview report: eligibility, financial reconciliation, identity-safe apply behavior, five-record delta, and approval gate. |
| `db-preview.json` | Authoritative dry-run result from `preview_import_batch`; hash `fab5007a...`; 300 records; complete blocking-error map. |
| `db-checks.json` | 41 database checks, including the hash equalities, approval-null checks, business baseline, and five-record delta. |
| `db-hash.txt` | Live authoritative hash captured after re-stage: `fab5007a...`. |
| `db-hash-before.txt` | Pre-restage hash: `02584f53...` (retained for comparison). |
| `db-canonical-payload.json` | Exact canonical payload text exported from `import_records`; 369,534 bytes; SHA-256 `4bbc2fb3...`. |
| `db-canonical-payload-before.json` | Old canonical payload text; SHA-256 `e2cf804b...`. |
| `g2-canonical-payload.json` | Corrected offline candidate; byte-identical to `db-canonical-payload.json`. |
| `g2-canonical-diff.json` | Exactly five changed records (`PDF-P04-R23`…`PDF-P04-R27`), each only at `payload.amount`, old `"11"` → `null`; all other 295 records unchanged. |
| `canonical-payload-hash-comparison.txt` | Readable comparison of the DB hash, Python recomputation, offline candidate, canonical file hashes, and live batch state. |
| `canonical-payload-hash-comparison.json` | Same comparison in machine-readable form, with every equality marked `PASS`. |
| `db-staged-records.json` | Exact staged rows exported from the database. |
| `db-summary.json` | Batch, runs, counts, and audit summary captured from the database. |
| `db-baseline-before.txt`, `db-baseline-after.txt` | Whole-database business baseline before and after the dry run. |
| `db-target-tenant-before.txt`, `db-target-tenant-after.txt` | Target-tenant counts before and after; zero business rows. |

Other preview artifacts: `g2-preview.json`, `g2-records.csv`, `g2-records.json`, `G2-RECORD-PREVIEW.md`, `g2-checks.json`, and `g2-reconciliation.json`.

## 3. Customer identity and BMR 115 apply tests

| File | Purpose |
|---|---|
| `apply-tests/G2-APPLY-TESTS.md` | Readable test report with exact customer IDs, before/after counts, HOLD reasons, BMR IDs, link amounts, replay, and rollback results. |
| `apply-tests/g2-apply-tests.sql` | Actual SQL source executed against the disposable database. |
| `apply-tests/g2-apply-tests-output.json` | Machine-readable results for all 50 checks and the captured before/after snapshots. |
| `apply-tests/g2-apply-tests-run.log` | Full psql transcript. |
| `apply-tests/g2_apply_tests.py` | Test runner; refuses any database other than `g2_disposable_20261110`. |
| `apply-tests/g2-apply-tests-stdout.txt` | Short console summary. |

Key results:

- C1 created `6c78c5a8-454d-4965-8781-e0fd899fbe45`; C2 and C5 reused that exact ID.
- C4 (same name, different identity) created `3119a271-837d-4887-82f1-e2ae91f39447`.
- C3 (same phone, conflicting full name) and C6 (two matching candidates) were `DEFERRED` with no ID; their previews report blocking HOLD errors.
- BMR 115 created BMR `b2eeb1d3-ed64-41b8-b7e9-d7789b2b37b6` with links `b3c38633-3275-435a-8baa-35014b2ababb` and `cd4e5717-07d8-4bfe-82bf-76b43a3141c2`, each ৳15,000, total ৳30,000, one BOOKING record. Replay applied 0. Rollback cancelled both links and preserved the reused customer.

## 4. Forward migration

| File | Purpose |
|---|---|
| `migration/G2-MIGRATION-EVIDENCE.md` | Readable migration evidence: forward fix, local application, `00086` unchanged proof, function hashes, disposable DB state. |
| `migration/00087_import_identity_and_booking_safety.sql` | Exact forward migration source; SHA-256 `D2337BE4...`. |
| `migration/00086_import_apply_gate.sql` | Exact unchanged predecessor copy; SHA-256 `4B02DB...`. |
| `migration/migration-state.json` | Local migration history, function identity/MD5, constraint, column, and batch state. |
| `migration/migration-file-proof.txt` | File sizes, hashes, mtimes, and Git status proving `00086` was not edited. |
| `migration-list-local.log` | `supabase migration list` proof that `00087` is local and remote. |
| `migration-list-local.utf8.log` | UTF-8 copy of the same log. |
| `migration-up-local.log` | `supabase migration up` proof: `{"applied":[]}`. |
| `migration-up-local.utf8.log` | UTF-8 copy of the same log. |

The migration adds:

- `APPLY_CUSTOMERS_ONLY` run mode;
- `import_records.entity_origin` (`CREATED` / `REUSED`);
- `import_normalize_identity_text`, `import_normalize_phone`, and `classify_import_customer`;
- identity-safe preview/apply/customers-only/rollback behavior;
- even distribution of one multi-plot booking amount across all links.

## 5. Old evidence preservation

| File | Purpose |
|---|---|
| `old-evidence/OLD-EVIDENCE-INTEGRITY.md` | Read-only snapshot and explanation of the preserved `g2-20261109` evidence. |
| `old-evidence/OLD-EVIDENCE-INTEGRITY.json` | Machine-readable file count, mtimes, manifest comparison, and old DB/offline hashes. |
| `old-evidence/SHA256SUMS-old-current.txt` | Current SHA-256 of every preserved old file, for future comparison. |

No old file has an mtime on or after 2026-11-10. The old directory's own manifest was written at 2026-11-09 11:30; the earlier session continued updating ten offline files at 12:15–12:27 the same day. The old DB evidence still reports `02584f53...` while the old offline candidate reports `fab5007a...`; the corrected directory resolves that inconsistency with fresh DB evidence.

## 6. Reproduction

```powershell
cd E:\real-estate-management-system

# Hash comparison (read-only against the local DB)
python -X utf8 test-artifacts\import-batch-20261028\migration-review\execution\g2-corrected-20261110\make_canonical_comparison.py

# Disposable apply tests (refuses any database other than g2_disposable_20261110)
python -X utf8 test-artifacts\import-batch-20261028\migration-review\execution\g2-corrected-20261110\apply-tests\g2_apply_tests.py

# Read-only old-evidence integrity snapshot
python -X utf8 test-artifacts\import-batch-20261028\migration-review\execution\g2-corrected-20261110\verify_old_evidence.py

# Final read-only batch/evidence verification
python -X utf8 test-artifacts\import-batch-20261028\migration-review\execution\g2-corrected-20261110\final_verification.py
```

## 7. Final live verification

| File | Purpose |
|---|---|
| `FINAL-VERIFICATION.txt` | Readable final live check of hash, `DRAFT` status, null approvals, 300 records, 204/96 statuses, no apply/rollback runs or audit actions, migrations, and evidence summaries. |
| `FINAL-VERIFICATION.json` | Same final check in machine-readable form; all 21 checks `PASS`. |

Final live result:

```text
authoritative_hash: fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a
batch_status: DRAFT
approved_by / approved_at / approved_payload_hash: null / null / null
record_count: 300
status_counts: {"ERROR": 96, "VALIDATED": 204}
run_modes: {"DRY_RUN": 2}
audit_actions: {"IMPORT_BATCH_CREATE": 1, "IMPORT_DRY_RUN": 2, "IMPORT_STAGE": 600}
migrations: ['00086:import_apply_gate', '00087:import_identity_and_booking_safety']
```

## 8. Integrity

`SHA256SUMS.txt` covers every file in this corrected directory except itself and `__pycache__`. Verify with:

```powershell
cd test-artifacts\import-batch-20261028\migration-review\execution\g2-corrected-20261110
Get-Content SHA256SUMS.txt | ForEach-Object {
  $hash, $path = $_ -split '  ', 2
  $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLower()
  if ($actual -ne $hash) { throw "MISMATCH: $path" }
}
"all checksums match"
```

## 9. Scope statement

- `approve_import_batch` was **not** called on `import-batch-20261028`.
- `apply_import_batch` was **not** called on `import-batch-20261028`.
- `apply_import_batch_customers_only` was **not** called on `import-batch-20261028`.
- The remote database was **not** touched.
- No database was reset.
- No previous evidence or report was overwritten or deleted.
- The batch remains `DRAFT` with null approval fields.
