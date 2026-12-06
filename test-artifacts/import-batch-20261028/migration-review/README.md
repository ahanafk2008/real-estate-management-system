# Migration review package — `import-batch-20261028`

**Status: G1 EVIDENCE COMPLETE (2026-11-02; UI addendum 2026-11-07). 57/57 automated checks PASS in throwaway databases; prerequisite rollback 12/12 PASS; pre-G1 backup restore 10/10 PASS; authenticated EN/BN STAFF UI checks PASS on a disposable stack; the local development DB is untouched at `00079`; no import payload exists.**
**See `G1-REPORT.md` for the authoritative results, exact migration hashes, direct local target verification, rollback evidence, and remaining localization gaps. Approval of G1 is approval to apply `00080`–`00086` locally only; the final import preview and its hash remain a separate, later approval (decision j). Execution commands: `FINAL-G1-CHECKLIST.md`.**

Prepared: 2026-10-29. Source decisions: `../DECISIONS-20261028.md` items (f), (g), (h), (i), (j).
Base plans: `../legacy-bmr-plan.md`, `../legacy-schedule-plan.md`, `../staging-import-plan.md`.

---

## 1. What is in this package

| File | Covers | Decision |
|---|---|---|
| `area-1-bmr-number-text.md` | `bmr_accounts.bmr_number` integer → text | (f) approved in principle |
| `area-2-legacy-schedule-mode.md` | `schedule_source` + `LEGACY_PENDING`, nullable installment terms | (g) approved |
| `area-3-price-nullable.md` | `properties.price` nullable ("not stated" ≠ 0) | (h) approved in principle |
| `area-4-import-staging.md` | Staging tables, idempotency, ADMIN-only enforcement, audit, transactions | (i) approved |
| `area-5-hash-approval-gate.md` | Deterministic payload hash + final-preview approval gate + invalidation | (j) approved |
| `regression-matrix.md` | Every regression/security test across the five areas, with evidence status | — |
| `final/00082_bmr_number_text.sql` | Reviewed migration (NOT in `supabase/migrations/`) | — |
| `final/00083_legacy_schedule_mode.sql` | Reviewed migration | — |
| `final/00084_properties_price_nullable.sql` | Reviewed migration | — |
| `final/00085_import_staging.sql` | Reviewed migration | — |
| `final/00086_import_apply_gate.sql` | Reviewed migration | — |
| `final/rollback/00080..00086_rollback.sql` | Executable rollback scripts (00080/00081 verified 12/12) | — |
| `FINAL-G1-CHECKLIST.md` | Exact apply commands, target confirmation, backup/hash evidence, expected post-apply state | — |
| `final/tests/00082..00086_*_test.sql` | Final test suites (executed by `run_g1_review.ps1`) | — |

The reviewed SQL is deliberately **outside** `supabase/migrations/` so that no tooling can apply it before approval. If approved, `00082`–`00086` are copied into `supabase/migrations/` unchanged (the mechanical RPC rewrites of area 1 are already generated in full — see `area-1` §7 for what was generated and how it was verified). `00080`/`00081` are existing untracked prerequisites that must be applied first.

## 2. Migration ordering (and why)

```
00082_bmr_number_text.sql          (text bmr_number — foundation for legacy headers)
00083_legacy_schedule_mode.sql     (schedule_source, LEGACY_PENDING, create_legacy_bmr_header)
00084_properties_price_nullable.sql(independent of 82/83; placed here for one linear series)
00085_import_staging.sql           (staging tables, RLS, stage/validate RPCs; dry-run asserts 82/83/84 present)
00086_import_apply_gate.sql        (payload hash, approve/apply/rollback RPCs, approval invalidation)
```

Hard dependencies:
- **00083 → 00082**: `create_legacy_bmr_header` inserts a text `bmr_number` (`315/1908` cannot exist before 00082).
- **00085 → 00082+00083+00084**: dry-run validation rule 7 (staging plan §7) refuses to run unless the three schema prerequisites are present.
- **00086 → 00085**: the approval gate operates on the staging tables.
- **00084** has no dependency on 82/83 (different table), but is kept in sequence so there is exactly one ordering to review, apply, and roll back.

Rollback is the exact reverse order. Each rollback script states its preconditions and its point of no return (see §4).

## 3. How the migrations were tested

1. **Database suites — PASS (57/57).** `run_g1_review.ps1` builds throwaway `postgres:15` Docker containers from the complete chain `00001`–`00081` plus `00082`–`00086`, runs every standalone suite, every concurrency race, the five final suites, the full rollback chain, and a clean re-apply. No test touches the local Supabase database or any real account. Results: `g1-results.csv` (57 PASS, 0 FAIL) and `g1-run.log`.
2. **Application checks — PASS.** `tsc --noEmit` exits `0`; `next build` compiles successfully after the property-detail localization fix (Next.js 16.3.1, 9/9 static pages); no `bmr_number: number` remains. `formatTaka(null)` was unit-checked: null/undefined/NaN → `Price not stated`, `0` → `৳0`, Bengali placeholder → `মূল্য উল্লেখ করা হয়নি`.
3. **Authenticated browser verification — PASS (disposable stack).** An isolated app copy on port 3010 ran against disposable Supabase stack `rems-g1-ui` (`00001`–`00086` + seed) with the seeded STAFF account. EN/BN locale switching, manual `00102` / auto `102` BMR numbering, leading-zero search, null/zero price rendering, `LEGACY_PENDING` display and payment block, customer/property workflows, property↔BMR linkage, and STAFF permission enforcement all passed. Evidence: `evidence/screenshots.csv`, `evidence/permissions.log`, `evidence/post-migration-state.txt`. No local DB writes.
4. **Rollback and restore — PASS.** `00080`/`00081` rollback scripts verified 12/12 (`prereq-rollback-results.csv`); the pre-G1 backup restored with 10/10 table integrity (`backup/restore-integrity.csv`).

## 4. Rollback posture and irreversible limits (summary)

| Migration | Safe rollback window | Point of no return |
|---|---|---|
| 00082 | Until the first non-numeric `bmr_number` exists (text→integer cast works) | After a non-numeric value is stored: type rollback is **lossy**; restore pre-migration backup instead |
| 00083 | Until the first `LEGACY_PENDING` header exists | After a legacy header exists: `installment_count/amount` cannot be made `NOT NULL` again without inventing terms; restore backup or keep |
| 00084 | Until the first NULL price is written (`NOT NULL` restore fails on NULLs) | After a NULL exists: clear it or restore backup; no schema path back |
| 00085 | Any time (staging tables only; export/dump staged rows first — dropping loses provenance) | None structural; provenance loss is the caution |
| 00086 | Any time (RPC/view layer only) | None |

A `pg_dump` backup taken immediately before the first migration was fully restored and verified on 2026-11-07 (10/10 tables by row count + MD5, `backup/restore-integrity.csv`) — that backup is the last-resort rollback for every point of no return. The only restore error is the pre-existing orphan `audit_logs_owner_id_fkey` defect, documented separately.

## 5. Evidence classification (applies to every area doc)

- **(A) Implemented evidence** — read-only verification of the current codebase/DB, each with `file:line`. This is fact.
- **(B) Automated test results** — results of suites actually executed on 2026-11-02 against throwaway databases. **57/57 PASS, 0 FAIL.** See `g1-results.csv`, `g1-run.log`, `g1-logs/`, and `G1-REPORT.md`.
- **(C) Remaining gaps/manual items** — localization gaps (Bengali `Schedule pending` still English; property detail mostly English-only; auth pages English), the local apply-day A1 checksum (pending approval), the orphan `audit_logs` FK decision, and the ADMIN-UI MFA method limitation. None of these is a failed G1 check.

## 6. What this package does NOT do

- Does not apply anything to the local development database; it remains at `00079`. `G1-REPORT.md` §10 lists the exact local-only apply sequence and asks for explicit approval first.
- Does not stage or import any record; held items (project name (a), BMR 101 (b)(c), BMR 111 (d)) remain excluded from every payload example.
- Does not treat bilingual Phase 1 acceptance as approval of any migration.
- Does not claim Bengali localization is complete; the remaining UI gaps are recorded in `G1-REPORT.md` §5.4 and §9.

## 7. The two approval gates after this review

1. **G1 — migration approval.** The evidence package is complete: exact ordered files, SQL/RPC inventory, app-file inventory, 57/57 test results, build, authenticated EN/BN UI evidence, rollback scripts 12/12, verified backup restore 10/10, and direct local target confirmation. You approve applying `00080`–`00086` to the **local development database only** → we follow `FINAL-G1-CHECKLIST.md`: copy `00082`–`00086` into `supabase/migrations/`, apply locally, verify the post-apply checksum/schema, rerun the suites, and report results. Anything that fails goes back to review. No import happens here.
2. **G2 — final-preview hash approval.** Only after G1 is verified: the final import preview (exact payloads, every record, per `staging-import-plan.md` §8) is produced with a deterministic SHA-256 over the complete payload set. Importing happens only after you explicitly approve that hash. Any payload change invalidates the approval (area 5).
