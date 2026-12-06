# Executable rollbacks 00080-00086

Apply in reverse order:

1. `00086_rollback.sql` — drop the gate RPCs. An IMPORTED batch is not undone;
   call `rollback_import_batch` first if that is the intent.
2. `00085_rollback.sql` — drops staging tables. **Data loss**: export staged
   provenance first.
3. `00084_rollback.sql` — price NOT NULL again. Refused while NULL prices exist.
4. `00083_rollback.sql` — removes `schedule_source` and the legacy RPCs.
   Refused once any LEGACY_* header exists (terms cannot be invented).
5. `00082_rollback.sql` — text back to integer. Refused once any non-numeric
   BMR number exists; at that point only a pre-migration backup is lossless.
6. `00081_rollback.sql` — restore the exact pre-00081
   `customer_documents_insert_own` / `bmr_documents_insert_own` policies from
   `00070_company_staff_normal_operations.sql:455-467`. No data modified.
7. `00080_rollback.sql` — drop `trg_land_registrations_deed_guard` and
   `public.land_registrations_deed_guard()`. No data modified.

Irreversible / lossy points:

- Any non-numeric BMR number (`315/1908`) makes 00082's type rollback lossy.
- Any LEGACY_* header makes 00083's NOT NULL restoration impossible.
- A NULL price cannot become NOT NULL without inventing a value (00084).
- Dropping staging tables destroys provenance (00085).
- Applied import business rows are soft-cancelled/deleted by
  `rollback_import_batch`; after that the batch is ROLLED_BACK and cannot be
  re-applied (the gate refuses), and the soft-deleted rows are not purged.
- audit_logs entries are immutable by design and are never removed.

**Prerequisites:** `00080` and `00081` are applied before `00082`. Their
rollback scripts live in this directory and were verified **12/12 PASS** by
`../../run_prereq_rollback_check.ps1` (guards present → rollbacks drop/restore
→ re-apply re-guards). See `../../prereq-rollback-results.csv` and
`../../prereq-rollback.log`. The tested pre-apply `pg_dump` (see
`../../G1-REPORT.md` §1) remains the last-resort fallback.
