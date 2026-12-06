# G1 review report — migration batch `import-batch-20261028`

**Prepared:** 2026-11-02
**Updated:** 2026-11-07
**Target:** local development only (`real-estate-management-system`, `127.0.0.1:54999` API / `127.0.0.1:54998` DB)
**Status:** **G1 database + build evidence: PASS (57/57 checks).** **Authenticated STAFF browser/locale evidence: PASS** against a disposable Supabase stack (`rems-g1-ui`; DB `55098`, API `55099`), so no fixtures or UI writes touched the local DB.
**Migrations applied to the local development DB: none.** The local DB remains at `00079` with its original data.
**Import payloads generated or written: none.** G2 remains a separate approval.

**Post-execution update — 2026-11-08:** The local-only G1 apply was approved and executed after this review. The local DB is now at `00086`; the full harness passed again at 57/57 post-apply; authenticated EN/BN smoke tests and disposable write tests completed. Final execution evidence: `execution/G1-FINAL-EXECUTION-REPORT.md`. The pre-approval statements below (local at `00079`, “none applied”) describe the review state as of 2026-11-07 and are retained for audit history.

This report is the evidence package requested before migration approval. It does not itself authorize an import, a BMR-number correction, or a production deployment.

---

## 1. Execution boundary and local target verification

| Check | Result | Evidence |
|---|---|---|
| App points at the local stack | **PASS** | `.env.local`: `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54999` |
| That port is the local Kong container | **PASS** | `docker port supabase_kong_real-estate-management-system` → `8000/tcp -> 0.0.0.0:54999` |
| Local DB is the running container | **PASS** | `supabase_db_real-estate-management-system`, port `54998 -> 5432` |
| Direct host-port connection check | **PASS** | A separate `postgres:15` client container connects to `host.docker.internal:54998` (the host-published port) and reports `direct_client\|postgres\|7682311328174899237\|00079\|56` — identical to the in-container check. `Test-NetConnection 127.0.0.1 -Port 54998` → `True` |
| Cluster identity matches | **PASS** | `pg_control_system().system_identifier` = `7682311328174899237` via the in-container socket, the host port from inside the DB container, and a separate client container |
| Local migration state before G1 apply | **00079** (79 history rows) | `select version from supabase_migrations.schema_migrations order by version desc limit 8` → `00079 … 00072` |
| CLI's own target resolution | **PASS (local)** | `npx supabase migration list` → `Target: local stack (127.0.0.1:54998)`; `00080`/`00081` pending; `00082`–`00086` not yet copied in |
| Local data baseline | 56 BMRs, 91 properties, 3,610 installments, 1,280 payment allocations, 0 NULL prices | read-only counts |
| G1 suites ran against the local DB | **No** | `run_g1_review.ps1` builds throwaway `postgres:15` containers (`rems-db-g1`, `rems-db-g1-rb`) and removes them; it never touches the local DB |
| Local DB schema/data written by this review | **No** | only read-only queries plus a `pg_dump` backup |

### Critical CLI warning

`supabase/.temp/project-ref` contains a linked remote project, `rems-dev` (`niogbmdctvlncxnylfez`). **Do not use `supabase db push` or `supabase migration up --remote` in this workspace** — those would target that remote project. The approved apply command is the CLI's **local default** (`npx supabase migration up`, no `--remote`), or an explicit `psql` against the local container. The target must be re-verified immediately before apply.

### Pre-apply backup — hash verified, restore tested

- File: `test-artifacts/import-batch-20261028/migration-review/backup/pre_g1_local_20261102.dump`
- Size: `2,567,559` bytes
- SHA-256: `ed378b819043b659d448e3157f2ef6d637ccbb3114fef4940f0baec6ae91b14e`
- Readability verified with `pg_restore --list` (1,409 TOC entries, custom format).
- **Full restore executed** into disposable database `rems_restore_admin` under the Supabase `supabase_admin` role (not plain `postgres:15`).
- **Restoration integrity: 10/10 PASS** (`backup/restore-integrity.csv`, SHA-256 `c295c65e5e8142881781d032a0b2a560db201664b8139aef4ab6b69d19ffc35b`): `audit_logs`, `bmr_accounts`, `bmr_documents`, `customer_documents`, `customers`, `installments`, `payment_allocations`, `profiles`, `properties`, and `schema_migrations` all match the live DB row-for-row by count and MD5.
- **Known live-data defect, not a backup defect:** restore reports `insert or update on table "audit_logs" violates foreign key constraint "audit_logs_owner_id_fkey"` — `Key (owner_id)=(e93275d3-9b73-4092-863d-49e93ca21547) is not present in table "profiles"`. The live DB already contains those 2 orphaned `audit_logs` rows and the FK is marked `convalidated=true`; the same violation reproduces when the constraint is validated against live data. All ten tables still restore with identical counts/hashes. Follow-up (document-only vs quarantine) is a separate data-repair decision, not part of G1.
- Conclusion: the backup is a **tested, integrity-verified** last-resort rollback artifact.

---

## 2. Exact ordered migration files

Apply in this order. `00080` and `00081` are untracked prerequisites already on disk; `00082`–`00086` are the reviewed batch files currently under `test-artifacts/…/final/`. At apply time they are copied **unchanged** into `supabase/migrations/`.

| # | Version | File (apply order) | Bytes | SHA-256 |
|---|---|---|---|---|
| 1 | 00080 | `supabase/migrations/00080_land_registration_deed_authorization_guard.sql` | 4,780 | `b91eadb2f3c6d119fd3447b12d05c8c61f948c7ac09c6d57b57bdf5d4c267f96` |
| 2 | 00081 | `supabase/migrations/00081_document_parent_lifecycle_guard.sql` | 2,972 | `ae651368cef64dfa9e8b260e2d7af7d33aeb79ef1d037fba269ef166609f2b37` |
| 3 | 00082 | `test-artifacts/import-batch-20261028/migration-review/final/00082_bmr_number_text.sql` | 58,130 | `b11fa2ba78c76bb1d60873f5870e1b72098b8e98c239047feaa62767e3f8cf2e` |
| 4 | 00083 | `test-artifacts/import-batch-20261028/migration-review/final/00083_legacy_schedule_mode.sql` | 53,817 | `b0a6eba6203c900af0e82cd28a65ac7037c738a6f4cc5a97ac720c033c0a366b` |
| 5 | 00084 | `test-artifacts/import-batch-20261028/migration-review/final/00084_properties_price_nullable.sql` | 4,542 | `ded92383a689414e5796dabfb180464a650d73457f80c883a22240416eca9b4d` |
| 6 | 00085 | `test-artifacts/import-batch-20261028/migration-review/final/00085_import_staging.sql` | 28,115 | `ebf09f31eda37083dd654adc092f7f4bca39b588e94941621bc0af14726bf75b` |
| 7 | 00086 | `test-artifacts/import-batch-20261028/migration-review/final/00086_import_apply_gate.sql` | 28,537 | `7dd44e381428e75a09e72623581a3624cd523e7d304f1cdb71adf4ff8aec0d9f` |

**Hard dependencies:** `00083 → 00082` (text `bmr_number`); `00085 → 00082 + 00083 + 00084` (dry-run preconditions); `00086 → 00085` (staging tables). `00084` is independent of 82/83 but kept in one linear series.

**Harness dedupe note:** `run_g1_review.ps1` currently adds all of `supabase/migrations/*.sql` **plus** `final/00082–00086`. Once the five files are copied into `supabase/migrations/`, the script must dedupe by filename before it is rerun; otherwise it would apply `00082`–`00086` twice. This is a harness-only adjustment at apply time and does not change any migration file.

---

## 3. Final SQL / RPC inventory

### 00080 — land-registration deed authorization guard

- Adds `public.land_registrations_deed_guard()` and `trg_land_registrations_deed_guard` (BEFORE UPDATE on `public.land_registrations`).
- STAFF may only attach a deed (`document_storage_key` NULL → non-NULL) on an authorized same-company registration; STAFF cannot replace, clear, detach, or metadata-only update a deed. ADMIN may attach/replace. Authorization is enforced in the database, not only the upload route.

### 00081 — document parent lifecycle guard

- Replaces two INSERT policies:
  - `customer_documents_insert_own`: parent customer must be authorized **and** `deleted_at IS NULL`.
  - `bmr_documents_insert_own`: parent BMR must be authorized **and** `status <> 'CANCELLED'` (COMPLETED remains eligible).
- No new tables/functions; owner/company semantics and all other policies are unchanged.

### 00082 — `bmr_accounts.bmr_number` integer → text

- Drops the integer default, converts in place with `bmr_number::text`, restores `nextval('public.bmr_number_seq')::text`.
- Adds `bmr_number_shape` CHECK: outer-trimmed, 1–40 characters, no control characters. Bengali digits, slashes, internal spaces, and leading zeros are allowed and never rewritten.
- Adds generated `bmr_number_key = upper(regexp_replace(btrim(bmr_number), '\s+', '', 'g'))` and unique index `uq_bmr_number_key_per_user (owner_id, bmr_number_key)`; drops `uq_bmr_number_per_user`.
- Recreates the three dependent views with unchanged calculations:
  - `v_bmr_ledger`
  - `v_installments_with_payment_state`
  - `v_development_charges_with_payment_state`
- Recreates 11 functions with the text type:
  - `create_bmr` — new 5-argument form with optional printed `p_bmr_number`; the 4-argument overload is dropped.
  - `record_payment`, `cancel_bmr`, `create_development_charge`, `edit_development_charge`, `create_registration_charge`, `edit_registration_charge`, `void_registration_charge`, `edit_bmr_property_booking_money`, `edit_installment_schedule`, `correct_bmr_financials`.
- Reissues grants. `create_land_registration` is re-granted; its body is unchanged here.
- **R4:** no `correct_bmr_number` function is created. The BMR identifier remains immutable this phase.

### 00083 — `LEGACY_PENDING` schedule mode

- Adds `bmr_accounts.schedule_source text NOT NULL DEFAULT 'GENERATED'` with values `GENERATED | LEGACY_PENDING | LEGACY_IMPORTED`.
- Drops `NOT NULL` from `installment_count` and `installment_amount`.
- Adds `bmr_schedule_terms` CHECK (**R1, database-enforced**):
  - `GENERATED` requires both terms non-NULL and `installment_amount > 0`.
  - `LEGACY_PENDING` / `LEGACY_IMPORTED` require both terms NULL.
- Recreates `v_bmr_ledger` with `schedule_source`; all calculations unchanged.
- New `create_legacy_bmr_header(...)`:
  - calls `public.require_admin(p_actor_id)` as its first statement (**R3**);
  - preserves the printed number exactly (outer trim only), creates a header with NULL terms and **no** installment rows;
  - records faithful `generated_at`, audit, and ownership history.
- New `promote_legacy_bmr_schedule(...)`:
  - calls `public.require_admin` (ADMIN-only) and refuses with zero non-cancelled schedule rows;
  - advances `LEGACY_PENDING → LEGACY_IMPORTED` only through the security-definer path; the table guard rejects every other write, including direct authenticated updates;
  - keeps the header's NULL terms; the `bmr_schedule_terms` CHECK remains the terms authority.
- Recreates `bmr_accounts_guard`: `schedule_source` is immutable, including trusted infrastructure; direct `LEGACY_PENDING → GENERATED` is refused. Only the promotion RPC may advance the state.
- Recreates schedule-dependent RPCs with explicit pending refusals:
  - `generate_installments`, `correct_bmr_financials`, `edit_installment_schedule`, `record_payment`, `early_settlement`, `create_land_registration`.
- Adds `payment_allocations_legacy_guard()` and `trg_payment_allocations_legacy_guard` (BEFORE INSERT OR UPDATE on `payment_allocations`) (**R2**): any allocation type (BOOKING / DEVELOPMENT / REGISTRATION / INSTALLMENT) referencing a `LEGACY_PENDING` header is refused, including direct DML. Historical payment rows stay in staging and are never written as allocations.

### 00084 — `properties.price` nullable

- Drops the column default and `NOT NULL`; the existing `price >= 0` CHECK remains, so NULL is allowed and negatives remain impossible.
- No backfill: a stored `0` stays `0` (confirmed zero); only omitted-price inserts produce NULL.
- No RPC or view computes on `price`; storage/validation semantics only.

### 00085 — import staging layer

- Tables: `import_batches`, `import_records`, `import_runs`.
- Triggers: company insert guards on all three tables; `updated_at` triggers on batches/records.
- RLS: company-scoped SELECT on all three; ADMIN-only write policies.
- RPCs: `create_import_batch`, `stage_import_record`, `stage_import_batch`, `preview_import_batch`.
- `preview_import_batch` is strictly read-only: zero business rows written; returns the deterministic payload hash and run/audit state.
- Staging is idempotent by `(batch_id, import_ref)`; re-staging is refused once the batch leaves `DRAFT`.

### 00086 — deterministic hash + approval gate

- `import_batch_payload_hash(p_batch_id)` — canonical SHA-256 over immutable staging fields only (`import_ref`, `entity_type`, `parent_ref`, `source_pages`, `source_row_ref`, flag set, `uncertain`, `payload`, `raw_payload`); excludes workflow status and `created_entity_id`.
- `resolve_import_entity(...)` — resolves staged references without inventing identities.
- `approve_import_batch(...)` — only from `DRY_RUN_OK`; stores approver + approved hash; audited.
- `apply_import_batch(...)` — requires `APPROVED` and recomputes the hash inside the transaction; one transaction, ordered CUSTOMER → PROJECT → PROPERTY → BMR_HEADER → BOOKING; retry-safe; exactly-once effect.
- `rollback_import_batch(...)` — soft-states created rows; refuses after downstream activity; does not invent deletions.
- Any post-approval payload change invalidates the approval and is refused at apply.

---

## 4. Affected application files

The working tree contains **116 modified tracked files** under `app/`, `components/`, `lib/`, `utils/`, plus new untracked i18n/BMR files. All pre-existing work is preserved; nothing was reverted. The migration-relevant groups are:

### 4.1 Types and core Money/format

- `lib/supabase/types.ts` — text BMR, nullable terms/price, `bmr_number_key`, `schedule_source`.
- `utils/format.ts` — `formatTaka(amount, placeholder = "Price not stated")`; null/undefined/NaN use the placeholder, `0` remains `৳0`.
- `components/ui/money.tsx` — passes the localized placeholder through `Money`.

### 4.2 BMR identifier (text) — pages, repositories, services

- `lib/repositories/bmr.repository.ts`, `globalSearch.repository.ts`, `export.repository.ts`, `ledger.repository.ts`, `payment.repository.ts`, `installment.repository.ts`, `devCharge.repository.ts`, `registrationCharge.repository.ts`, `landRegistration.repository.ts`, `refund.repository.ts`, `settlement.repository.ts`, `property.repository.ts`.
- `lib/services/bmr.service.ts`, `pdf.service.ts`, `notification-producers.ts`, `document.service.ts`, `landRegistration.service.ts`, `property.service.ts`.
- `lib/search/engine.ts`, `app/actions/search.ts`, `app/actions/payment.ts`.
- BMR UI: `app/(app)/bmrs/page.tsx`, `app/(app)/bmrs/[id]/page.tsx`, `app/(app)/bmrs/[id]/cancel/page.tsx`, `app/(app)/bmrs/[id]/link-plot/page.tsx`, `components/bmr/*`, `components/payment/*`, `components/installment/*`, `components/dev-charge/*`, `components/registration/*`, `components/settlement/*`, `components/refund/*`.
- Search/pickers keep BMR numbers as strings (leading zeros preserved).

### 4.3 Pending schedule (LEGACY_PENDING) UI

- `lib/bmr/schedule.ts` (new) — `hasPendingSchedule()` and `PENDING_SCHEDULE_LABEL = "Schedule pending"`.
- `components/bmr/bmr-header.tsx`, `components/bmr/tabs.tsx`, `lib/services/pdf.service.ts` — pending label instead of null-term arithmetic.
- BMR detail surfaces are currently English-only; the label is intentionally non-localized there. The localized list/dashboard surfaces use the message catalog.

### 4.4 Null price UI and exports

- `components/property/property-card.tsx`, `components/property/property-edit.tsx`, `components/property/property-edit-button.tsx`.
- `app/(app)/properties/page.tsx`, `app/(app)/properties/[id]/page.tsx`, `app/(app)/properties/new/PropertyForm.tsx`.
- `app/(app)/dashboard/page.tsx`, `app/(app)/financial/*`, `app/(app)/projects/*`, `app/(app)/customers/*`, `app/(app)/trash/page.tsx`.
- CSV/PDF/audit display paths pass the localized placeholder.

### 4.5 Bilingual Phase 1 (preserved, separate from DB migrations)

- `lib/i18n/config.ts`, `server.ts`, `actions.ts`, `catalog.ts`; `components/i18n/locale-provider.tsx`, `language-switcher.tsx`; `components/layout/AppShell.tsx`, `nav.ts`; `app/layout.tsx`, `app/globals.css`.
- Vendored Bengali font: `app/fonts/NotoSansBengali-Variable.ttf` (+ OFL license).
- Localized pages currently using `getMessages()`: `app/layout.tsx`, dashboard, BMR list, property list, installments, payments, customers list.
- Locale cookie: `rems_locale` (`en` default, `bn` supported); switching never writes business data.

### 4.6 Prerequisite-app changes (00080/00081)

- `app/api/documents/upload/route.ts`, `app/api/documents/download/route.ts`, `app/api/land-registrations/documents/upload/route.ts`.
- `components/customer/customer-document-button.tsx`, `components/land-registration/attach-deed.tsx`, `components/lifecycle/remove-button.tsx`, `components/trash/*`.
- `lib/services/document.service.ts`, `lib/services/landRegistration.service.ts`.

**Build status (post property-detail localization fix):** `npx tsc --noEmit` → exit `0`; `npx next build` → compiled successfully (Next.js 16.3.1, TypeScript finished, 9/9 static pages). Log: `g1-next-build-post-property-fix.log` (4,348 bytes; SHA-256 `1df9bab0d4152d414c539abab8ea88fd2893034d916e1396cdb6169dd3758ce1`). No `bmr_number: number` or `bmrNumber: number` remains.

---

## 5. Test evidence

### 5.1 G1 harness — 57/57 PASS

- Command: `powershell -NoProfile -ExecutionPolicy Bypass -File test-artifacts\import-batch-20261028\migration-review\run_g1_review.ps1`
- Results: `g1-results.csv` — **57 rows, 57 PASS, 0 FAIL**.
- Log: `g1-run.log` — ends `G1 REVIEW: PASS`; throwaway containers removed.
- CSV SHA-256: `b2f1fb54d68ba089fb17ea98d172a7b29ea2f46d63319483e41bd03a2ab7f3ad`
- Log SHA-256: `4c9d39c76af0a8cfdfdd982126d4def3022c77dff2fc7f022dcadaed475f0b7e`

| Phase | Checks | Result |
|---|---|---|
| Standalone regression suites (all `supabase/tests/*.sql` except concurrency + fixtures) | 35 | **PASS** |
| New final suites `00082`–`00086` | 5 | **PASS** |
| Concurrency races (payment, edit vs record, refund, BMR link, BMR cancel, settlement, STAFF promotion) | 7 | **PASS** |
| Rollback structural checks (`00086`→`00082`) | 5 | **PASS** |
| Re-apply `00082`–`00086` + all five final suites | 5 | **PASS** |
| **Total** | **57** | **57/57 PASS** |

The 35 standalone suites include the three prerequisite tests `land_registration_deed_guard_test.sql`, `document_parent_lifecycle_test.sql`, and `document_staff_upload_authorization_test.sql`, all PASS.

**Harness quirk:** the PowerShell wrapper can report exit code `1` because Docker/psql write benign NOTICEs to stderr. The authoritative gates are the CSV (zero FAIL) and the runner's final `G1 REVIEW: PASS`; do not treat the wrapper's exit code alone as a test failure.

### 5.2 What the suites assert

- **00082 (BMR text):** 4-arg `create_bmr` still auto-numbers; identity/terms/50 installments preserved; `315/1908` stored exactly; `0042` leading zeros preserved; whitespace-variant conflict; exact duplicate same owner conflicts while cross-owner is allowed; auto-numbering skips manual keys; non-trusted mutation guard; three views return text with unchanged totals; 4-arg overload removed; **no `correct_bmr_number`**.
- **00083 (LEGACY_PENDING):** existing GENERATED BMR unchanged; legacy header has exact number, NULL terms, no installment rows, faithful `generated_at`, audit/ownership history; STAFF refused by `require_admin`; `generate_installments` refused while pending and works on control; booking link + terms on pending; ledger exposes `schedule_source` and pending is booking-only payable; `schedule_source` immutable; R1 term constraints; promotion refused with zero schedule rows; R2 allocation trigger blocks direct BOOKING insert; RPCs refuse pending headers.
- **00084 (price nullable):** omitted price → NULL (no default 0); confirmed 0 distinct; priced inserts unchanged; negative rejected; column-grant surface unchanged; RLS unchanged; no public view exposes `price`; CHECK allows NULL.
- **00085 (staging):** idempotent staging; STAFF denied stage via RPC/direct DML/cross-owner read; dry-run purity (zero business rows); state machine + audit; hash returned; typed schedule projection.
- **00086 (hash gate):** deterministic SHA-256; one-character change changes hash; apply refused on DRAFT/wrong hash/mismatched approval; approve only from `DRY_RUN_OK`; stale approval refused; clean apply exactly-once; STAFF denied; successful rollback; atomicity + retry; rollback refused after downstream activity.

### 5.3 `formatTaka(null)` — PASS

Executed with Node v24.15.0 (native TypeScript stripping) against `utils/format.ts`:

| Input | Output |
|---|---|
| `null` | `Price not stated` |
| `undefined` | `Price not stated` |
| `NaN` | `Price not stated` |
| `0` | `৳0` |
| `null` + Bengali placeholder | `মূল্য উল্লেখ করা হয়নি` |

The Node process emitted a `MODULE_TYPELESS_PACKAGE_JSON` warning on stderr and the wrapper exited `1`; the five values printed successfully. This is a module-format warning, not a test failure.

### 5.4 Authenticated browser and locale evidence — PASS

**Environment:** disposable Supabase stack `rems-g1-ui` (API `127.0.0.1:55099`, DB `55098`) with migrations `00001`–`00086` + seed; isolated app copy at `E:\opencode-temp\rems-g1-app` running `next dev --webpack -p 3010`. Authenticated as the seeded **STAFF** account `staff@rems-dev.test` (the seeded ADMIN requires mandatory MFA; no password/OTP was handled for ADMIN). All UI writes below went to the disposable stack, **never** to the local DB.

Evidence: `evidence/screenshots.csv` (10 screenshots + SHA-256), `evidence/permissions.log`, `evidence/post-migration-state.txt`.

| Check | Result | Evidence |
|---|---|---|
| EN/BN locale switching in the authenticated shell | **PASS** | `rems_locale` cookie switches `en` ↔ `bn`; Bengali nav and labels render (dashboard, customers, BMRs, properties) |
| BMR numbering — manual printed number | **PASS** | Created BMR `00102` through the UI; stored and displayed exactly as `BMR 00102` in EN and BN; leading zeros preserved; ID `05da37c8-ed41-418e-9829-c0f2a7548ed4` |
| BMR numbering — blank field auto-number | **PASS** | Created BMR with the number blank; review showed `BMR number  Auto`; result `BMR 102`; ID `1fd51dd8-a5a0-4ce1-a413-50494a3347b8` |
| BMR search — leading zeros significant | **PASS** | `/search?q=00102` returns only `00102`; `/search?q=102` returns `102` (and a plot match), not `00102`; `BMR 00102` resolves exactly |
| Null price placeholder — list | **PASS** | EN shows `Price not stated`; BN shows `মূল্য উল্লেখ করা হয়নি` |
| Null price placeholder — detail | **PASS** | Detail page localizes the placeholder via the catalog; BN `মূল্য উল্লেখ করা হয়নি`, EN `Price not stated` |
| Confirmed zero price | **PASS** | `G1-ZERO-PRICE` renders `৳0` in both locales, distinct from NULL |
| `LEGACY_PENDING` schedule label | **PASS (EN) / GAP (BN)** | EN shows `Schedule pending`, no bogus `0 × ৳0`; BN still shows the English `Schedule pending` — recorded as a localization gap, not silently changed |
| `LEGACY_PENDING` payment block | **PASS** | Payment wizard shows “This BMR has no outstanding balance…”; Continue disabled even with an amount entered |
| Customer workflow | **PASS** | Created fake customer `G1 Test Customer (fake)` (`9c551a67-…`); detail page and activity timeline render in EN/BN |
| Property workflow | **PASS** | Created `G1-NULL-PRICE` (blank price) and `G1-ZERO-PRICE`; edit/list/detail/history/activity render |
| Property ↔ BMR end-to-end | **PASS** | Linked `G1-NULL-PRICE` to BMR `00102` with booking money `৳5,000`; BMR shows `1 linked plot` and contract value `৳1,45,000`; property detail EN/BN shows `BMR 00102`, history, and activity |
| STAFF destructive permission | **PASS** | Direct REST `DELETE` on the test customer returned `200` with `[]`; row still exists (`customer_still_exists=1`). STAFF UI exposes only Edit/Phone/More→View/Link — no delete/cancel controls |
| R3 ADMIN-only legacy RPC | **PASS** | STAFF RPC call denied `400` `P0001`: `actor 00000000-0000-0000-0000-000000000002 does not have ADMIN role` |
| JS console errors during the flows | **NONE observed** | Browser console error list empty for the BMR/property/link pages |

**Remaining localization gaps (UI-only, separate from DB work):**
1. Bengali locale renders `Schedule pending` in English; no `schedulePending` catalog key exists yet.
2. The property detail page is still mostly English-only; only the price placeholder is localized.
3. Login/auth pages remain English (outside Phase 1 scope).

The earlier blocker (no authenticated session) is resolved for G1 purposes through the disposable stack and the seeded STAFF account; no ADMIN MFA or OTP was bypassed.

---

## 6. R1–R4 decisions — implementation evidence

| Decision | Implementation | Evidence |
|---|---|---|
| **R1** — `LEGACY_PENDING` must have NULL terms; DB-enforced; transitions validate terms/schedule first | `bmr_schedule_terms` CHECK enforces NULL terms; `promote_legacy_bmr_schedule` is ADMIN-only and requires non-cancelled schedule rows; `generate_installments`/`edit_installment_schedule` refuse pending | 00083 SQL; suite tests 5, 8c, 11a–c, 12 — PASS |
| **R2** — block all allocations on `LEGACY_PENDING`, including booking/development/registration/installment; preserve historical rows in staging; UI shows pending | `record_payment` pending refusal; `payment_allocations_legacy_guard` BEFORE INSERT OR UPDATE on any allocation type; staging preserves historical rows; pending label in BMR UI | 00083 SQL §L; suite tests 8a, 9 — PASS; authenticated UI payment block PASS |
| **R3** — `create_legacy_bmr_header` uses `require_admin`; verify server-side auth and DB permissions | First statement is `v_actor := public.require_admin(p_actor_id)`; `security definer`, `search_path=public`; revoked from public/anon, granted to authenticated; STAFF refused and no header created | 00083 SQL lines 190–284; suite test 4/4b — PASS |
| **R4** — defer `correct_bmr_number`; keep identifier immutable | No `correct_bmr_number` function; `bmr_accounts_guard` still rejects identifier mutation; suite asserts the function is absent | 00082 suite test 12 — PASS; 00083 guard test — PASS |

---

## 7. G1 conditions checklist

| Condition | Result | Notes / evidence |
|---|---|---|
| Show exact ordered migration files | **PASS** | §2, with sizes and SHA-256 |
| Show final SQL/RPC changes | **PASS** | §3 |
| Show affected application files | **PASS** | §4 (116 modified tracked + new i18n/BMR files) |
| Show rollback limitations | **PASS** | §8; executable `final/rollback/00080–00086` |
| Confirm local-development-only target | **PASS** | §1; direct `host.docker.internal:54998` connection, `system_identifier` match, explicit warning against the linked remote project |
| Verify pre-G1 backup and restoration integrity | **PASS** | §1; SHA-256 verified; restore 10/10 tables match by row count + MD5; orphan-audit FK documented as pre-existing live-data defect |
| Preserve uncommitted work; no reset/volume deletion | **PASS** | No reset, no volume deletion, no revert; dirty tree preserved |
| Run existing + new regression tests | **PASS** | 57/57; 35 standalone + 5 final + 7 concurrency + 5 rollback + 5 reapply |
| Replace NOT TESTED with actual results | **PASS** | `regression-matrix.md` updated; remaining items are localization gaps, document-only limitations, and post-approval checks |
| Verify BMR creation/numbering | **PASS** | 00082 suite tests 1–7, 11–12; `personal_erp_bmr_numbering_test.sql` PASS; authenticated UI manual `00102` and auto `102` PASS |
| Verify customer/property workflows | **PASS** | Existing suites PASS; authenticated STAFF UI customer create/detail and property create/edit/list/detail PASS; property ↔ BMR link PASS |
| Verify permissions | **PASS** | security/RLS/company-isolation/staff/direct-write suites PASS; R3 test PASS; authenticated STAFF delete no-op and ADMIN-only RPC denial PASS |
| Verify ledger totals | **PASS** | 00082 view tests 9–11; 00083 pending ledger test 7; payment/settlement suites PASS; linked-plot contract value `৳1,45,000` verified in UI |
| Verify null-price handling | **PASS** | 00084 suite PASS; `formatTaka` unit PASS; authenticated EN/BN list and detail rendering PASS; confirmed `0` still `৳0` |
| Verify both locales | **PASS with documented gaps** | Authenticated EN/BN switching, BMR numbers, price placeholder, pending label, and workflows PASS; Bengali `Schedule pending` remains English (gap recorded) |
| Fix/test `formatTaka(null)` | **PASS** | §5.3; `0` still `৳0` |
| Test migration rollback; document irreversible points | **PASS** | §8; `00080`/`00081` rollback scripts tested 12/12; `00082`–`00086` rollback structural checks PASS; pre-G1 backup restore 10/10 integrity PASS |
| Keep project name / BMR 101 / BMR 111 unresolved; hold three accounts; stage historical rows | **PASS** | No payload generated; held items remain excluded; no business rows written |
| Dry-run must exclude gated records | **PASS (mechanism) / NOT REACHED (actual payload)** | 00085 G1/G2 prove HELD/duplicate records block `DRY_RUN_OK`; no PDF payload was generated in G1, so the actual held-record exclusion is a G2 check |
| Do not import PDF records during G1 | **PASS** | No import payload generated or applied |

---

## 8. Rollback plan and irreversible points

Executable scripts: `test-artifacts/import-batch-20261028/migration-review/final/rollback/`.

Apply in reverse order:

1. `00086_rollback.sql` — drop the gate RPCs. **An `IMPORTED` batch is not undone**; call `rollback_import_batch` first if that is the intent.
2. `00085_rollback.sql` — drop the three staging tables. **Data loss:** export staged provenance first.
3. `00084_rollback.sql` — restore `price NOT NULL` (and the default if applicable). **Refused while NULL prices exist.**
4. `00083_rollback.sql` — remove `schedule_source`, the legacy RPCs, and the allocation trigger. **Refused once any `LEGACY_*` header exists** (terms cannot be invented).
5. `00082_rollback.sql` — text back to integer. **Refused once any non-numeric BMR number exists**; at that point only a pre-migration backup is lossless.

### Irreversible / point-of-no-return

| Migration | Safe until | Point of no return |
|---|---|---|
| 00082 | First non-numeric `bmr_number` is stored | After `315/1908` or any non-numeric value: type rollback is lossy; restore the backup |
| 00083 | First `LEGACY_*` header exists | After a legacy header: `installment_count/amount` cannot be `NOT NULL` again without inventing terms |
| 00084 | First NULL price is written | A NULL price cannot become `NOT NULL` without inventing a value |
| 00085 | Any time structurally | Dropping staging tables destroys provenance; export first |
| 00086 | Any time structurally | Applied imports are not undone by the schema rollback; use `rollback_import_batch` first |

After `00082`–`00086`, continue in reverse for the prerequisites:

6. `00081_rollback.sql` — restore the exact pre-00081 `customer_documents_insert_own` / `bmr_documents_insert_own` policies from `00070_company_staff_normal_operations.sql:455–467`. No data modified.
7. `00080_rollback.sql` — drop `trg_land_registrations_deed_guard` and `public.land_registrations_deed_guard()`. No data modified.

### 00080/00081 rollback verification — 12/12 PASS

- Scripts: `final/rollback/00080_rollback.sql` (626 bytes), `00081_rollback.sql` (1,491 bytes).
- Harness: `run_prereq_rollback_check.ps1` on a throwaway `postgres:15` database built from the full chain.
- Results: `prereq-rollback-results.csv` — **12/12 PASS** (SHA-256 `3ecfdc6b3075fa22f74b78786a88eb42d2aba8845fed9b3da4db5245b8da9c66`). The sequence proves: guards present → both rollbacks drop/restore → **re-apply re-guards**.
- Log: `prereq-rollback.log` (SHA-256 `9ac5907a69d01ddf8d3a7bcee8b0a8b79293dc8dba338002a68859a559f6d76c`).

**Local backup:** `backup/pre_g1_local_20261102.dump`, SHA-256 `ed378b819043b659d448e3157f2ef6d637ccbb3114fef4940f0baec6ae91b14e`; full restore tested 10/10 (see §1).

---

## 9. Remaining gaps and limitations

1. **Localization gaps (UI-only, separate from DB work).** Bengali locale displays `Schedule pending` in English (no catalog key); the property detail page is mostly English-only apart from the price placeholder; login/auth pages remain English. None of these blocks G1.
2. **Local apply-day A1 checksum.** The 56 existing BMR rows will be compared before/after the actual `00082` apply. Baseline is recorded below; the post-apply comparison is intentionally pending until approval.
3. **Refusal audit limitation.** Gate refusals abort the RPC transaction, so no refusal audit row survives. Successful approve/apply/rollback are audited. The 00086 E5 test asserts this behavior.
4. **Orphan `audit_logs` FK.** The live DB contains 2 `audit_logs` rows for missing profile `e93275d3-9b73-4092-863d-49e93ca21547`; the FK is marked validated but the restore reports the violation. This is a pre-existing live-data defect. Decide separately between document-only and quarantine/repair; it does not affect G1 migration correctness.
5. **Admin authenticated UI.** The seeded ADMIN requires mandatory MFA; no OTP was handled. ADMIN-only behavior was verified through authenticated API calls (`create_legacy_bmr_header`) and DB tests, while normal UI workflows used the seeded STAFF account. This is an accepted test-method limitation, not a BLOCKED item.

### Pre-apply local baseline (for the A1 check)

```
bmr_count=56
bmr_md5=f9e15ba45db737122e6a11b047a7b7c4
bmr_non_numeric=0
bmr_dup_keys=0
props_count=91
props_md5=a588b4e3b813d93f11996d663847f6cb
inst_count=3610
alloc_count=1280
null_price=0
```

`bmr_md5` is `md5(string_agg(bmr_number::text || '|' || id::text || '|' || owner_id::text, ',' order by id))`. After `00082`, the same expression over the text column must equal `f9e15ba45db737122e6a11b047a7b7c4`.

---

## 10. Exact apply sequence (NOT executed)

The full command-level checklist is in `FINAL-G1-CHECKLIST.md`. Only after explicit G1 approval:

1. **Confirm the target is local** — `Test-NetConnection 127.0.0.1 -Port 54998`; direct `psql` reports `system_identifier=7682311328174899237`, `max(version)=00079`, 56 BMRs. **Never** run `supabase db push`, `--remote`, or anything that resolves to `rems-dev` (`niogbmdctvlncxnylfez`).
2. **Confirm the backup** — `pre_g1_local_20261102.dump` SHA-256 `ed378b819043b659d448e3157f2ef6d637ccbb3114fef4940f0baec6ae91b14e`; restore already verified 10/10.
3. **Confirm migration hashes** — compare `supabase/migrations/00080–00081` and `final/00082–00086` against `migration-hashes-sha256.csv` before copying.
4. **Copy `final/00082–00086` unchanged** into `supabase/migrations/`; dedupe `run_g1_review.ps1`'s migration list by filename (see §2 note).
5. **Apply locally only** — `npx supabase migration up` with no `--remote` (or explicit `psql` against `127.0.0.1:54998`). Expected order: `00080`, `00081`, `00082`, `00083`, `00084`, `00085`, `00086`.
6. **Verify post-apply state** — migration history `00080`–`00086`; `bmr_number` type `text`; `price` nullable; `bmr_schedule_terms` constraint; `trg_payment_allocations_legacy_guard`; A1 checksum unchanged (`f9e15ba45db737122e6a11b047a7b7c4`); row counts unchanged (56 BMR / 91 properties / 3,610 installments / 1,280 allocations / 0 NULL prices).
7. **Re-run the full harness** — 57/57 checks against throwaway DBs built from the updated migrations folder.
8. **Run the authenticated smoke test** — EN and BN on the local app (`127.0.0.1:3000`): BMR numbering, price placeholders, LEGACY PENDING, customer/property workflows, permissions.
9. **Report post-apply results. Stop before generating or applying any G2 import payload.**

---

## 11. G1 verdict and approval request

**Database migrations, rollback chain, build, and automated tests: PASS (57/57).**
**Prerequisite `00080`/`00081` rollback: PASS (12/12).**
**Pre-G1 backup restore integrity: PASS (10/10 tables).**
**Authenticated EN/BN STAFF UI verification: PASS** on a disposable stack; remaining gaps are localization-only.
**No migration has been applied to the local DB. No import payload exists.**

The five outstanding safeguards requested before re-approval are now satisfied:

1. **Rollback** — executable `00080`/`00081` rollback scripts, verified 12/12; the pre-G1 backup was also fully restored with 10/10 table integrity.
2. **Target confirmation** — direct `127.0.0.1:54998` connection and cluster identity `7682311328174899237` verified; `supabase db push`, `--remote`, and the linked `rems-dev` project remain prohibited.
3. **Working tree preserved** — 116 modified tracked files, 1,130 untracked, 0 deleted; no reset, no volume deletion, migration hashes recorded.
4. **Authenticated browser blocker resolved** — disposable stack + seeded STAFF account; EN/BN BMR numbering, price placeholders, LEGACY PENDING, customer/property workflows, and permissions tested.
5. **Final checklist** — `FINAL-G1-CHECKLIST.md` contains exact commands, target confirmation, backup evidence, hashes, expected post-apply state, and rollback steps.

I am requesting explicit approval to apply the seven ordered migrations (`00080`–`00086`) to the **local development database only**, and to run the post-apply verification in `FINAL-G1-CHECKLIST.md`. This request does **not** include approval to import PDF records, to resolve the project name, to modify BMR 101 or BMR 111, or to touch the three held accounts.

G2 remains separate: the complete final import preview, every payload, and its deterministic SHA-256 must be presented and explicitly approved before any import writes occur. Any payload change invalidates that approval.

**Approval requested:** apply `00080`–`00086` locally and run post-apply verification? (yes / no)
