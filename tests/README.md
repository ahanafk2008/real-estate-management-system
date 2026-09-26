# tests/

Verification ecosystem for REMS. It contains **three different kinds of
artifact**, and they are not interchangeable:

| Kind | Where | Re-runnable? |
| --- | --- | --- |
| Repeatable regression scripts | `tests/*.py`, `scripts/e2e-*.py`, `tests/*.spec.ts` | Yes — safe to run against the running local stack, no `supabase db reset` |
| Live probes / one-off drivers | ad-hoc `tests/*.py` produced during a batch | Only while the live data they probe still looks the way they assume |
| Historical evidence | `tests/batch*/` (reports, logs, JSON, screenshots) | No — kept as evidence, never deleted, never re-run as a gate |

Nothing in `tests/batch*/` is part of the current gate. They are the recorded
evidence of earlier batches and must be preserved as-is.

## Canonical environment

The repeatable scripts assume the **canonical local demo environment**:

* Next.js app on **http://localhost:3000** (`npm run dev`)
* Local Supabase stack from the local, git-ignored `supabase/config.toml`,
  whose ports are moved out of the Windows/WinNAT reserved range (see the
  `[api]` comment):
  * Kong / REST / Auth / RPC gateway — **:54999**
  * Postgres — **:54998**, Studio — **:54997**
  * Mailpit (the `inbucket` container) — UI/API **:54996**, SMTP **:54995**
* Host ports the CLI would use by default (`54321` API, `54322` DB, `54323`
  Studio, `54324`/`54325` mail) are **not reachable on this machine**; older
  harnesses that mention them (and the historical `:549xx` variants) document
  the environment of their batch, not the current one.
* Chromium is driven headless over the DevTools Protocol. Existing script CDP
  ports: `9222`–`9242` (e.g. `e2e-mfa-auth-matrix.py` 9225,
  `e2e-settlements.py` 9226, `e2e-settlement-create-verify.py` 9227,
  `reg-charge-runtime-verify.py` 9227, `search-global-verify.py` 9228).
  `e2e-settlement-create-verify.py` and `reg-charge-runtime-verify.py` share
  port `9227`, so run them one at a time (running both concurrently makes the
  second script attach to the first script's browser).
* Scripts that sign in as the MFA-enrolled seeded admin read the enrollment
  secret persisted at `scripts/_mfa_secret.txt` (git-ignored, produced by an
  earlier enrollment run; **no factor is ever created, changed or bypassed**).

Seeded credentials are the ones already used throughout the repository's E2E
scripts: `admin@rems-dev.test` (ADMIN, MFA-enrolled) and `staff@rems-dev.test`
(STAFF, no MFA), both with the demo password documented in
`supabase/seed/seed.sql` / the existing scripts. Seeded business data lives in
`supabase/seed/seed.sql` (BMR numbers start at 100) and
`supabase/seed/demo_seed.sql` (DEMO customers, `DEMO-1xx` plots).


## Repeatable regression scripts

These resolve their fixtures **dynamically** from the current database and
clean up / restore what they touch, so they can be re-run on the live stack:

| Script | Surface | Mutates? |
| --- | --- | --- |
| `tests/reg-charge-runtime-verify.py` | Registration charges UI + theme (CDP) | Creates one clearly-marked charge (unique per-run marker) and voids it through the UI at the end |
| `scripts/e2e-settlements.py` | `/financial/settlements` list, search, pagination, detail (CDP) | Read-only apart from the sign-in session |
| `scripts/e2e-settlement-create-verify.py` | Early-settlement create flow end-to-end (CDP) | Creates one settlement on a dynamically discovered eligible plot-less BMR, then cancels it again via the canonical `cancel_settlement` RPC |
| `scripts/e2e-mfa-auth-matrix.py` | Sign-in / MFA routing matrix (CDP) | Creates temporary probe accounts, then retires them (hard-deleted where the 00075 audit-anchoring schema allows, otherwise deactivated/inert — never falsely reported as deleted) |
| `tests/financial-correction-verify.py` | `correct_bmr_financials` full-correction invariants (REST, as the seeded admin) | Corrects BMRs 100/101 relative to their **current** ledger baseline, then restores it |
| `tests/search-global-verify.py` | Global `/search` smoke test, read-only (CDP) | No |
| `tests/receipt-record-verify.py` | Record Payment wizard receipt-number field end-to-end: payment detail, payments list, receipt PDF, DB rows (CDP) | Creates two payments on a dynamically discovered ACTIVE BMR — one with receipt `TEST-REC-001`, one with the field empty; recorded as normal behavior (no cleanup) |
| `tests/partial-installment-verify.py` | Partial installment payments (D-2) end-to-end: ৳1,000 manually allocated to one installment, then the remainder completing the same installment — payment detail, ACTIVE allocations, installment cache, `v_installments_with_payment_state`, `v_bmr_ledger`, BMR Installments tab display, and the "no target without a remaining balance" guard (CDP + REST) | Records two real payments on the earliest **untouched** ACTIVE installment of a dynamically discovered ACTIVE BMR, leaving it fully paid — recorded as normal behavior (no cleanup); re-runnable because the next run picks the following installment. Shares CDP port `9227` with the settlement/reg-charge scripts, so run one at a time |
| `tests/d1d3-payment-failure-verify.py` | Record Payment failure experience (D-1 + D-3): a keyboard-driven failed submission stays on Review with a focused `role="alert"` banner carrying only the canonical friendly copy (no Postgres/RPC internals), Tab exits into Previous/Record Payment, a two-tab stale-allocation probe proves raw plpgsql rejection text is sanitized, retry succeeds with the double-click guard intact (D-2 partial lifecycle), and banner geometry holds at 320/390/412/1280 (CDP + REST) | Records two real payments (the retry success and the probe's first tab) on dynamically discovered **untouched** installments — recorded as normal behavior (no cleanup); re-runnable because the next run picks the following installments. Shares the settlement-harness CDP port `9227` with the settlement-derived scripts, so run one at a time |
| `tests/notification-producers-verify.py` | Tier-1 synchronous notification producers — PAYMENT_RECEIVED / REFUND_STATUS_CHANGED / BMR_STATUS_CHANGED (CDP + read-only REST) | Creates payments and refunds through the real UI, then cancels the chosen BMR (the terminal state it verifies); seeds a fresh fixture via the app's `create_bmr` RPC only when no eligible BMR exists |
| `tests/documents-reliability-verify.py` | Documents reliability — dead-code removal (static), upload orphan cleanup, download missing-object 404 handling (CDP + REST) | Creates scratch `customer_documents` rows (`RELIABILITY-SCRATCH-*`, `is_current=false`) and scratch upload prefixes, all removed in `finally`; never mutates DEMO rows/objects; requires DEMO BMR/customer/deed fixtures (`demo_seed.sql` + `demo_documents.ps1`) for the download phase; prints per-check PASS/FAIL plus a final `DOCUMENTS RELIABILITY VERIFY: PASS/FAIL` and exits non-zero on failure |

### Script dependency chain

`tests/notification-producers-verify.py` is **not self-contained**: it
dynamically imports `tests/receipt-record-verify.py` and reuses that module's
exported Record Payment wizard helpers (`h`, `MAIN`, `RECORD_SHEET`,
`click_button`, `set_value`, `run_wizard`). The receipt helper itself reuses
the shared `tests/settlement-runtime-verify.py` harness (login incl. MFA, CDP
plumbing, navigation). Keep all three files together — a fresh checkout needs
the whole chain:

    notification-producers-verify.py
        → receipt-record-verify.py
            → settlement-runtime-verify.py

### Recommended run order (Batch 13 scripts)

1. Confirm the app and stack are up: `http://localhost:3000`,
   `http://127.0.0.1:54999/rest/v1/`, Mailpit `http://127.0.0.1:54996`.
2. `python tests/search-global-verify.py` (read-only smoke, STAFF account).
3. `python scripts/e2e-settlements.py`
4. `python scripts/e2e-settlement-create-verify.py`
5. `python tests/reg-charge-runtime-verify.py`
6. `python tests/financial-correction-verify.py`
7. `python tests/partial-installment-verify.py`
8. `python scripts/e2e-mfa-auth-matrix.py`
9. `npx playwright test tests/settlements-search.spec.ts`

Every script prints a per-check `PASS`/`FAIL` line and a summary, and exits
non-zero on failure. Items 2–7 are the ones designed to be repeatable; run the
read-only/least-mutating ones first so a failure in a mutating step cannot mask
a UI regression.

## Playwright spec

`tests/settlements-search.spec.ts` is the only Playwright spec, and the minimal
root config `playwright.config.ts` (chromium only, `baseURL`
`http://localhost:3000`, single worker) exists so it can run. The spec's admin
suite is **intentionally skipped** because MFA is required for ADMIN accounts —
do not remove that skip or route around MFA to "fix" it. The staff-side
settlement search coverage in that spec runs without MFA.

## SQL regression suites

`supabase/tests/*.sql` hold the database-level suites (RLS/company isolation,
BMR lifecycle, payments, refunds, settlements, invitations, MFA guards,
concurrency, integrity, …). They are driven by
`./supabase/tests/run_tests.ps1`, which applies the migrations + `seed/seed.sql`
into a **throwaway `postgres:15` container** and runs the suites there, so they
are independent of the live stack.

Two verification modes therefore coexist:

* **live stack** — CDP/browser scripts and the REST-based verifiers above;
  these prove what the running application actually does with canonical demo
  data;
* **fresh database** — `run_tests.ps1` SQL suites; these prove the schema,
  policies and RPC contracts from scratch.

## DEMO companion workflow

The canonical DEMO dataset has tracked companion files in `supabase/seed/`.
They must be run in exactly this order:

```text
migrations
→ seed.sql
→ demo_seed.sql
→ demo_seed_expansion.sql
→ demo_documents.ps1
→ demo_verify.sql
→ demo_cleanup.sql
```

### `demo_documents.ps1` prerequisites

* Local Supabase running (canonical ports above).
* PowerShell
  (`powershell -ExecutionPolicy Bypass -File supabase\seed\demo_documents.ps1`).
* `curl.exe` available on `PATH` (the uploader shells out to it per object).
* `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` — read from the
  process environment first, otherwise from the git-ignored `.env.local`,
  which is where local credentials/config live (see `.env.example`).
* DEMO seed already present: every storage key is read from the live DEMO
  metadata rows, so `demo_seed.sql` must have run first.

### `demo_cleanup.sql` prerequisites

* Local **development** Supabase.
* Superuser/postgres execution (it briefly sets
  `session_replication_role = replica` to bypass the no-delete triggers).
* DEMO data already seeded.
* **Development-only**: cleanup refuses to run unless the database GUC
  `app.environment` is `development` (same safety gate as `seed.sql` /
  `demo_seed.sql`). It only ever removes DEMO-marker rows, never base
  `seed.sql` data.

### Storage buckets

Both the uploader and the cleanup operate on exactly these three private
buckets:

* `customer-documents`
* `bmr-documents`
* `land-registration-documents`

### Contracts and known limitations

* The uploader is **idempotent**: deterministic DB-derived object keys plus
  `x-upsert=true` mean a re-run overwrites the same objects instead of
  creating duplicates or stale objects.
* The uploader and cleanup operate **only** on the DEMO storage namespace
  defined by the seed contract (`*/DEMO-*` keys); non-DEMO documents are
  never uploaded over or deleted.
* `demo_cleanup.sql` **intentionally retains `audit_logs` and `profiles`** —
  the architecture has no audit delete path; do not broaden the cleanup to
  remove them.
* Known current limitations (Batch 54 — recorded here, deliberately not
  solved by the adoption batch):
  * notifications generated for DEMO entities are not removed;
  * `land_registration_plots` is not currently produced by tracked DEMO seed
    paths.
* `demo_seed_expansion.sql` is part of the supported workflow and runs
  immediately after `demo_seed.sql`.

## Known live-stack probe residue

The current local database is **not** a pristine canonical seed database. The
following records are historical/live-stack residue and must not be treated as
canonical seed fixtures. They are audit-anchored and/or financially entangled,
so **no cleanup is permitted** — do not delete, restore or "fix" any of them:

1. **BMR 101** — canonical seed row whose status was intentionally mutated to
   `CANCELLED` by notification-producer verification. It must **NOT** be
   restored to `ACTIVE` and `rebuild_bmr_caches` must **not** be re-run for it.
2. **BMRs 222 / 223 / 224** — NT-PROD probe fixtures; terminal historical
   records. Do not treat them as canonical fixtures.
3. **BMR 270** — created by a live execution of the container-only concurrency
   SQL suite; historical residue.
4. **BMRs 253 / 254, Scope Company B and Acts fixtures** — leaked from a live
   execution of `acts_fixtures.sql`; historical residue.
5. **BMR 100** — canonical fixture, but it carries additional payment/refund
   residue from the live concurrency test, so its financial baseline is
   environment-dependent.
6. **RUNTIME-VERIFY registration charges** — cancelled/voided by repeatable
   verification; audit-anchored and intentionally retained.
7. **Settlement create/cancel cycles on BMR 230** — intentional inert residue
   from repeatable settlement verification.
8. **MFA temporary accounts/workspaces** — audit-anchored; deactivated rather
   than deleted where deletion is blocked by FK/audit contracts.
9. **BMR 245** — retained fixture from a historical partial demo-seed run.

## SQL suites must never run against the live stack

There is a strict distinction between the two Postgres surfaces on this machine:

* **LIVE STACK** — app on `:3000`; current local Supabase/Kong on **:54999**;
  current Postgres on **:54998**. These ports contain **persistent development
  data**.
* **THROWAWAY SQL TEST ENVIRONMENT** — used by the SQL regression harness
  (`supabase/tests/run_tests.ps1`); intended for destructive/transactional
  fixture execution and must **not** be replaced with the live Postgres
  connection.

**Never point `supabase/tests/*.sql` at the persistent local Postgres :54998.**
The SQL suites assume a throwaway/container database with rollback semantics;
the 2026-09-19 live execution caused financial/probe residue because that
assumption was violated.


## Known gaps / deferred coverage

* **`/invite` browser acceptance E2E is deferred.** The invitation flow mutates
  invitations and accounts and has no agreed cleanup contract yet, so no browser
  test drives it. Existing Batch 4Z coverage (RPC + GoTrue paths, and
  `supabase/tests/batch4z_staff_invitations_test.sql`) remains in place and
  untouched.
* **Fresh-DB `extensions` harness issue** — the throwaway-container harness and
  the local stack do not expose the same `extensions` schema surface; this is a
  separate, still-open harness concern (`tests/env-fix/`) and is not worked
  around by weakening the live-stack scripts.
* **Historical probe residue is intentionally retained** — the Batch 14 audit
  established the accumulated probe rows (extra workspaces, probe BMRs) are
  audit-anchored and/or financially entangled, so no cleanup is performed; see
  "Known live-stack probe residue" above.
* Any check that still needs a live-only probe fixture is documented in the
  script that consumes it, and such scripts are explicitly live probes rather
  than repeatable regression gates.

## Quality gates

`npm run lint` and `npx tsc --noEmit` remain the static gates; the scripts above
are the runtime gates.
