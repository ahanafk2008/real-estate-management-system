# FINAL G1 MIGRATION EXECUTION CHECKLIST

**Batch:** `import-batch-20261028`
**Prepared:** 2026-11-07
**Scope:** apply migrations `00080`–`00086` to the **local development database only** (`supabase_db_real-estate-management-system`, `127.0.0.1:54998`).
**Status:** NOT EXECUTED. This checklist does not authorize itself. Run it only after an explicit **yes** to the G1 approval request.
**G2:** completely separate. Do not generate, stage, approve, or apply any PDF import payload as part of this checklist.

---

## 0. Hard prohibitions

Never run any of the following while executing this checklist:

- `npx supabase db push`
- `npx supabase migration up --remote` / `--linked`
- `npx supabase link --project-ref niogbmdctvlncxnylfez`
- any command whose target resolves to the linked remote project `rems-dev` (`niogbmdctvlncxnylfez`)
- `git reset --hard`, `git clean -fd`, or any command that discards the working tree
- deletion of Docker volumes or database reset commands
- any G2 import generation or application

The only approved database target is the local container / host port below.

---

## 1. Target confirmation (run first, abort on any mismatch)

Run from `E:\real-estate-management-system`.

```powershell
# 1a. Host port reachable
Test-NetConnection 127.0.0.1 -Port 54998 -InformationLevel Quiet
# Expected: True

# 1b. Port mapping is the local DB container
docker port supabase_db_real-estate-management-system 5432
# Expected: 0.0.0.0:54998 and [::]:54998

# 1c. In-container identity and state
docker exec supabase_db_real-estate-management-system psql -U postgres -d postgres -tA -F '|' -c "select current_database(), (select system_identifier from pg_control_system()), (select max(version) from supabase_migrations.schema_migrations), (select count(*) from public.bmr_accounts);"
# Expected: postgres|7682311328174899237|00079|56

# 1d. Direct host-port connection from a separate client container
docker run --rm -e PGPASSWORD=postgres postgres:15 psql -h host.docker.internal -p 54998 -U postgres -d postgres -tA -F '|' -c "select 'direct_client', current_database(), (select system_identifier from pg_control_system()), (select max(version) from supabase_migrations.schema_migrations), (select count(*) from public.bmr_accounts);"
# Expected: direct_client|postgres|7682311328174899237|00079|56

# 1e. Confirm the linked ref is the remote project (must NOT be the target)
Get-Content supabase\.temp\project-ref
# Expected: niogbmdctvlncxnylfez  (rems-dev — never target this)
```

**Abort immediately if:** `system_identifier` is not `7682311328174899237`, the latest migration is not `00079`, the BMR count is not `56`, or port `54998` is not the local container.

---

## 2. Backup evidence (run before applying)

```powershell
$backup = 'test-artifacts\import-batch-20261028\migration-review\backup\pre_g1_local_20261102.dump'
(Get-Item $backup).Length
# Expected: 2567559

(Get-FileHash $backup -Algorithm SHA256).Hash
# Expected: ED378B819043B659D448E3157F2EF6D637CCBB3114FEF4940F0BAEC6AE91B14E
```

Restoration was already verified on 2026-11-07:

- Restored database: `rems_restore_admin` under the Supabase `supabase_admin` role.
- `backup/restore-integrity.csv`: **10/10 tables PASS** (row count + MD5): `audit_logs`, `bmr_accounts`, `bmr_documents`, `customer_documents`, `customers`, `installments`, `payment_allocations`, `profiles`, `properties`, `schema_migrations`.
- CSV SHA-256: `C295C65E5E8142881781D032A0B2A560DB201664B8139AEF4AB6B69D19FFC35B`.
- The only restore error is the pre-existing orphan `audit_logs_owner_id_fkey` defect (2 live rows for missing profile `e93275d3-9b73-4092-863d-49e93ca21547`). It is documented separately and is not a backup defect.

**Abort if the backup is missing or its hash differs.**

---

## 3. Preserve the working tree and migration hashes

```powershell
git rev-parse --short HEAD
# Expected: bc37bad

# Recorded pre-G1 baseline: 116 modified tracked, 1,130 untracked, 0 deleted.
# New evidence files created after that capture legitimately increase the untracked count.
# The invariant is: 0 deleted and no tracked file reverted.
(git status --porcelain=v1 | Where-Object { $_ -match '^ D|^D ' }).Count
# Expected: 0
```

Verify all seven migration hashes against `migration-hashes-sha256.csv`:

| Version | File | SHA-256 |
|---|---|---|
| 00080 | `supabase/migrations/00080_land_registration_deed_authorization_guard.sql` | `B91EADB2F3C6D119FD3447B12D05C8C61F948C7AC09C6D57B57BDF5D4C267F96` |
| 00081 | `supabase/migrations/00081_document_parent_lifecycle_guard.sql` | `AE651368CEF64DFA9E8B260E2D7AF7D33AEB79EF1D037FBA269EF166609F2B37` |
| 00082 | `test-artifacts/import-batch-20261028/migration-review/final/00082_bmr_number_text.sql` | `B11FA2BA78C76BB1D60873F5870E1B72098B8E98C239047FEAA62767E3F8CF2E` |
| 00083 | `test-artifacts/import-batch-20261028/migration-review/final/00083_legacy_schedule_mode.sql` | `B0A6EBA6203C900AF0E82CD28A65AC7037C738A6F4CC5A97AC720C033C0A366B` |
| 00084 | `test-artifacts/import-batch-20261028/migration-review/final/00084_properties_price_nullable.sql` | `DED92383A689414E5796DABFB180464A650D73457F80C883A22240416ECA9B4D` |
| 00085 | `test-artifacts/import-batch-20261028/migration-review/final/00085_import_staging.sql` | `EBF09F31EDA37083DD654ADC092F7F4BCA39B588E94941621BC0AF14726BF75B` |
| 00086 | `test-artifacts/import-batch-20261028/migration-review/final/00086_import_apply_gate.sql` | `7DD44E381428E75A09E72623581A3624CD523E7D304F1CDB71ADF4FF8AEC0D9F` |

```powershell
Get-ChildItem 'supabase\migrations' -Filter '*.sql' | Where-Object { $_.Name -match '^0008[0-1]_' } | ForEach-Object {
  "$($_.Name) $((Get-FileHash $_.FullName -Algorithm SHA256).Hash)"
}
Get-ChildItem 'test-artifacts\import-batch-20261028\migration-review\final' -Filter '*.sql' | Where-Object { $_.Name -match '^0008[2-6]_' } | ForEach-Object {
  "$($_.Name) $((Get-FileHash $_.FullName -Algorithm SHA256).Hash)"
}
```

**Abort on any hash mismatch.**

---

## 4. Copy the reviewed batch into the migrations folder

```powershell
$final = 'test-artifacts\import-batch-20261028\migration-review\final'
Copy-Item "$final\00082_bmr_number_text.sql"            'supabase\migrations\' -Force
Copy-Item "$final\00083_legacy_schedule_mode.sql"       'supabase\migrations\' -Force
Copy-Item "$final\00084_properties_price_nullable.sql"  'supabase\migrations\' -Force
Copy-Item "$final\00085_import_staging.sql"             'supabase\migrations\' -Force
Copy-Item "$final\00086_import_apply_gate.sql"          'supabase\migrations\' -Force
```

Then re-verify the five hashes **in their new location**. Also dedupe `run_g1_review.ps1`'s migration list by filename before any harness rerun (it currently adds `supabase/migrations/*.sql` plus `final/00082–00086`; running both would apply the batch twice).

**Expected:** `supabase/migrations/` now contains 86 SQL files, `00001`–`00086`.

---

## 5. Apply migrations — local only

**Approved command (no remote flags):**

```powershell
npx supabase migration up
```

- This is the CLI's local default and resolves to `127.0.0.1:54998`.
- Do **not** add `--remote` or `--linked`.
- Do **not** use `supabase db push`.

**Expected order:** `00080`, `00081`, `00082`, `00083`, `00084`, `00085`, `00086`.
**Expected result:** all seven applied, no error. If any migration fails, stop; do not continue and do not repair by hand.

---

## 6. Post-apply verification

```powershell
docker exec supabase_db_real-estate-management-system psql -U postgres -d postgres -tA -F '|' -c "
select 'history', max(version), count(*) from supabase_migrations.schema_migrations;
select 'bmr_type', data_type, udt_name from information_schema.columns where table_schema='public' and table_name='bmr_accounts' and column_name='bmr_number';
select 'price', is_nullable, data_type from information_schema.columns where table_schema='public' and table_name='properties' and column_name='price';
select 'schedule_source', is_nullable, column_default from information_schema.columns where table_schema='public' and table_name='bmr_accounts' and column_name='schedule_source';
select 'constraint', conname from pg_constraint where conrelid='public.bmr_accounts'::regclass and conname='bmr_schedule_terms';
select 'trigger', tgname from pg_trigger where tgrelid='public.payment_allocations'::regclass and tgname='trg_payment_allocations_legacy_guard';
select 'counts', (select count(*) from public.bmr_accounts), (select count(*) from public.properties), (select count(*) from public.installments), (select count(*) from public.payment_allocations), (select count(*) from public.properties where price is null);
select 'bmr_md5', md5(string_agg(bmr_number::text || '|' || id::text || '|' || owner_id::text, ',' order by id)) from public.bmr_accounts;
select 'props_md5', md5(string_agg(id::text || '|' || price::text, ',' order by id)) from public.properties;
"
```

**Expected post-apply state:**

| Check | Expected |
|---|---|
| Migration history | latest `00086`, **86** rows |
| `bmr_accounts.bmr_number` | `text` / `text` |
| `properties.price` | nullable `YES`, type `numeric` |
| `bmr_accounts.schedule_source` | `NOT NULL`, default `'GENERATED'::text` |
| `bmr_schedule_terms` constraint | present |
| `trg_payment_allocations_legacy_guard` | present |
| BMR / property / installment / allocation counts | `56` / `91` / `3610` / `1280` |
| NULL prices | `0` |
| `bmr_md5` (A1 checksum) | `f9e15ba45db737122e6a11b047a7b7c4` (unchanged) |
| `props_md5` | `a588b4e3b813d93f11996d663847f6cb` (unchanged) |
| Staging tables | `import_batches`, `import_records`, `import_runs` exist and are empty |

**Abort/report if:** the A1 checksum changes, any count changes, or any object is missing.

Then rerun the full harness:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File test-artifacts\import-batch-20261028\migration-review\run_g1_review.ps1
```

**Expected:** `g1-results.csv` **57/57 PASS, 0 FAIL** and `G1 REVIEW: PASS` in the log. The wrapper may exit `1` because of benign NOTICEs; the CSV and final log line are authoritative.

---

## 7. Authenticated post-apply smoke test (local app)

Use the existing local app on `http://127.0.0.1:3000` (do not kill or replace it). Sign in manually with a real local account; **do not** request, store, or enter any password or OTP on behalf of the user.

**Write-safety note:** read-only rendering checks are safe on the local DB. For create-numbering checks that write data, prefer a disposable copy of the post-migration DB. If you create records in the local DB, label every one clearly as fake (for example `G1-SMOKE (fake)`) and record the IDs; do not delete or rewrite existing business data.

Check in **English** and **Bengali**:

1. BMR list/detail opens; existing 56 BMR numbers display exactly as before (no reformatting, no reassignment).
2. Create a **fake** BMR with a printed number such as `00199`; confirm leading zeros are preserved. Then create one with a blank number and confirm auto-numbering increments without reusing existing numbers. Use disposable fake data only.
3. Property list/detail: a property with a blank price shows `Price not stated` / `মূল্য উল্লেখ করা হয়নি`; a confirmed `0` shows `৳0`.
4. `LEGACY_PENDING`: no such real record should be created in the local DB during this smoke test. Verify the UI/code path only if a safe fixture already exists; otherwise rely on the disposable-stack evidence. Do not invent legacy headers on live data.
5. Customer and property create/edit/detail workflows still work; activity/history render.
6. STAFF permissions: no delete/cancel controls; destructive calls remain no-ops/denied. ADMIN-only legacy RPC remains denied to STAFF.
7. Record any failure with the exact page, locale, and console/network error. Stop and report; do not patch the DB to make a test pass.

---

## 8. Rollback procedure (only if post-apply verification fails)

Apply in reverse order. Each script is idempotent and modifies no business data except where noted.

```powershell
$rb = 'test-artifacts\import-batch-20261028\migration-review\final\rollback'
foreach ($f in @(
  '00086_rollback.sql',
  '00085_rollback.sql',
  '00084_rollback.sql',
  '00083_rollback.sql',
  '00082_rollback.sql',
  '00081_rollback.sql',
  '00080_rollback.sql'
)) {
  Write-Host "Applying $f"
  Get-Content "$rb\$f" -Raw | docker exec -i supabase_db_real-estate-management-system psql -U postgres -d postgres -v ON_ERROR_STOP=1
  if ($LASTEXITCODE -ne 0) { Write-Error "Rollback failed at $f"; break }
}
```

Known rollback refusals (by design):

- `00086_rollback.sql` does not undo an `IMPORTED` batch; call `rollback_import_batch` first.
- `00085_rollback.sql` drops staging tables; export provenance first.
- `00084_rollback.sql` is refused while NULL prices exist.
- `00083_rollback.sql` is refused once any `LEGACY_*` header exists.
- `00082_rollback.sql` is refused once any non-numeric BMR number exists.

`00080`/`00081` rollbacks were verified **12/12 PASS** (`prereq-rollback-results.csv`, SHA-256 `3ECFDC6B3075FA22F74B78786A88EB42D2ABA8845FED9B3DA4DB5245B8DA9C66`).

**Last resort — restore the pre-G1 backup** (destructive; only if the ordered rollbacks fail):

```powershell
docker cp 'test-artifacts\import-batch-20261028\migration-review\backup\pre_g1_local_20261102.dump' supabase_db_real-estate-management-system:/tmp/pre_g1.dump
docker exec supabase_db_real-estate-management-system pg_restore -U postgres -d postgres --clean --if-exists --no-owner /tmp/pre_g1.dump
```

Then re-run the restore-integrity checks; expected 10/10. Note the known orphan `audit_logs_owner_id_fkey` error.

---

## 9. Stop conditions

Stop and report immediately if any of the following occurs:

- target identity/migration/BMR count mismatch in §1;
- backup hash mismatch in §2;
- migration hash mismatch in §3;
- any migration error in §5;
- A1 checksum or row counts change in §6;
- harness has any FAIL;
- any authenticated smoke-test failure that indicates data loss or unauthorized access.

Do not improvise fixes on live data. Do not proceed to G2 under any outcome of this checklist.

---

## 10. Approval record

| Field | Value |
|---|---|
| G1 approval (yes/no) | **PENDING** |
| Approved by | — |
| Approval date | — |
| Target | local only: `supabase_db_real-estate-management-system`, `127.0.0.1:54998` |
| Cluster identity | `7682311328174899237` |
| Pre-apply migration | `00079` |
| Migrations to apply | `00080`–`00086` (7 files) |
| Backup | `pre_g1_local_20261102.dump` |
| Backup SHA-256 | `ED378B819043B659D448E3157F2EF6D637CCBB3114FEF4940F0BAEC6AE91B14E` |
| Restore integrity | 10/10 tables PASS |
| Automated evidence | 57/57 PASS; 12/12 prerequisite rollback PASS |
| G2 payload | **NONE — separate approval required** |
