# Area 1 — `bmr_number` integer → text

Decision (f), APPROVED IN PRINCIPLE. Draft: `drafts/00082_bmr_number_text.sql` · Rollback: `drafts/rollback/00082_rollback.sql` · Tests: `drafts/tests/00082_bmr_number_text_test.sql`

## 1. Current schema and behavior — (A) implemented evidence

| Fact | Reference |
|---|---|
| Column: `bmr_number integer not null default nextval('public.bmr_number_seq')` | `supabase/migrations/00006_bmr_accounts.sql:10` |
| Sequence starts 100, not owned by the column (import may `setval` freely) | `supabase/migrations/00003_sequences.sql:13-18` |
| Global unique index replaced by per-owner index `uq_bmr_number_per_user (owner_id, bmr_number)` (no `deleted_at` predicate: `bmr_accounts` has no soft-delete column; the 00029 comment says "partial" but the executed SQL is not) | `supabase/migrations/00029_bmr_per_user_sequence.sql` |
| Immutability: `bmr_accounts_guard()` rejects any change to `bmr_number`, `generated_at`, `installment_count`, `installment_amount` for non-trusted writers | `supabase/migrations/00070_company_staff_normal_operations.sql:306-337` |
| `is_trusted_infra` escape = current_user is superuser / bypassrls / table owner (i.e. SECURITY DEFINER postgres-owned RPCs pass) | `00070_company_staff_normal_operations.sql:147-156` |
| `create_bmr` never accepts a number; lets the default allocate it; reads it back into `v_number integer` for the audit string | `00070_company_staff_normal_operations.sql:652-719` |
| No FK anywhere references `bmr_accounts.bmr_number` (all FKs use `id uuid`) | column definitions 00004-00077; searched |
| 3 views expose `bmr_number` and pin its type: `v_bmr_ledger` (00039:434), `v_installments_with_payment_state` (00050), `v_development_charges_with_payment_state` (00051) | read in full this session |
| 10 SECURITY DEFINER RPCs select `bmr_number` into integer locals or compare it numerically | list in §3 below |
| Application: 176 `bmr_number` matches across TS/TSX; 8 repositories numeric-parse queries with `Number(trimmed)`; search scoring `kind: "number"`; dashboard numeric sort | exact file:line list in §3 |

Consequence: the column cannot represent `315/1908`, `155/1912` (or a future `0042`) without a type change. Nothing today writes a manual number.

## 2. Proposed behavior

- `bmr_accounts.bmr_number text not null`, preserving the printed value exactly (only outer whitespace trimmed); 1–40 chars; no control characters; Bengali digits, slashes, internal spaces preserved; never transliterated, never renumbered.
- New generated column `bmr_number_key text` = `upper(regexp_replace(btrim(bmr_number), '\s+', '', 'g'))` — whitespace-insensitive, case-insensitive duplicate key. `315/1908` and `315 / 1908` conflict; `৩১৫/১৯০৮` and `315/1908` remain **distinct** (no silent script mapping — Latin mapping was rejected, decision e).
- Uniqueness: `uq_bmr_number_key_per_user (owner_id, bmr_number_key)` replaces the old index (same per-owner scope as today; no soft-delete predicate because `bmr_accounts` has no `deleted_at`).
- Automatic numbering: column default `(nextval('public.bmr_number_seq')::text)`; `create_bmr` loops `nextval` until the produced key is free for that owner, so a manual `101` and future auto-numbers coexist without reassigning anything. Manual numbers never consume the sequence.
- Immutability: unchanged guard semantics (compares values, works for text); correction only through a future ADMIN-only audited RPC — **out of scope this phase** (plan §5.4 recommended deferral; flagged for your confirmation).
- Ordering: lists by `generated_at desc` (sequence-equivalent for existing data); exports lexicographic by `bmr_number` and documented as such. `Number(bmr_number)` disappears from the codebase.
- Western digits for operational numbers stay a UI/mapping rule (decision e); the DB stores whatever the source printed.

## 3. Exact affected objects

**Migrations dropped/recreated:** `v_bmr_ledger` (def. 00039:432-564), `v_installments_with_payment_state` (00050), `v_development_charges_with_payment_state` (00051) — recreated with identical columns/calculations; `bmr_number` simply arrives as text. No `CASCADE`; every dependent listed explicitly.

**Constraints/indexes:** drop `uq_bmr_number_per_user`; add `bmr_number_shape` CHECK, generated `bmr_number_key`, `uq_bmr_number_key_per_user`.

**RPCs redefined in the draft (latest definitions):**

| Function | Latest definition | Change |
|---|---|---|
| `create_bmr` | `00070:652` | + optional `p_bmr_number text default null` (full 5-arg body in the draft; 4-arg callers keep working); auto-loop uses key; manual path validates shape + per-owner key conflict (`23505` mapping) |
| `generate_installments` | `00070:723` | none (no bmr_number local) — listed to show it was checked |
| `record_payment` | `00070` | `v_*` integer locals receiving `bmr_number` → text |
| `cancel_bmr` | `00076` | same |
| `create_development_charge`, `edit_development_charge` | `00070` | same |
| `create_registration_charge`, `edit_registration_charge` | `00070` | same |
| `void_registration_charge` | `00058` | same |
| `edit_bmr_property_booking_money`, `edit_installment_schedule`, `correct_bmr_financials` | `00070` | same |
| `create_land_registration` | `00070` | same |

These nine are **mechanical** (`v_number integer` → `v_number text`, comparison/concatenation only — verified plan §7.2). The review draft contains the full `create_bmr` body and, for the nine, the exact per-function change; at apply time each body is regenerated in full from its latest definition and verified by: (a) catalog query asserting no `bmr_accounts`-touching function still declares an integer bmr-number local, (b) the whole existing test suite passing. **This generation step has not happened yet (C).**

**RLS:** no policy change. Column grants from `00047` on `properties` are unrelated. `authenticated` keeps SELECT on the views; function EXECUTE grants are re-issued after each redefinition (`revoke … from public, anon; grant execute … to authenticated;` — drop loses them otherwise).

**Application files (specified, not yet written — C):**
- 8 numeric-query repositories → text/key search: `ledger.repository.ts:72`, `globalSearch.repository.ts:215,365` (`numericBmrQuery`), `property.repository.ts:126`, `landRegistration.repository.ts:154`, `refund.repository.ts:80`, `devCharge.repository.ts:88`, `payment.repository.ts:403`, `registrationCharge.repository.ts:59`, `installment.repository.ts:131`.
- `search.service.ts:55-102` `kind: "number"` → identifier/text scoring (no numeric coercion).
- `dashboard/page.tsx:137` numeric sort → `generated_at desc`; `globalSearch.repository.ts:573` `padStart` sortKey → text ordering; `financial/refunds/new/page.tsx:157` `?? 0` fallback → `?? null`/`"…"`.
- Types in `bmr.repository.ts:47`, `settlement.repository.ts`, pickers (`components/settlement/bmr-picker.tsx:12`, `components/payment/bmr-picker.tsx:12`, `components/refund/payment-picker.tsx:14`), `create-form.tsx:337`, `installments-table.tsx`, etc.: `number` → `string`.
- `lib/supabase/types.ts` regenerated (8 `bmr_number` fields → string).
- New optional "Existing BMR number (optional)" field in `components/bmr/create-wizard.tsx` (blank = auto; exact-value review step; conflict shows error, never reassigns).
- Already safe (verified): PDF service `String(bmr.bmr_number)` concatenations (`pdf.service.ts:71,89,255-256,308,357,466,616,764,779,900-901`), CSV export (`export.repository.ts`), notifications, `activity-display.ts`, audit enrichment — all interpolate text.

## 4. Dependency and existing-data analysis

- **Your workspace:** 0 BMR rows (empty workspace, verified earlier) — the conversion has zero target-data risk.
- **Docker harness seed:** contains numeric BMRs (e.g. 101 referenced by settlement/concurrency tests). `integer::text` is lossless and injective, so per-owner uniqueness is preserved by the type change itself; the seeded tests must pass unchanged after the swap.
- **Uniqueness:** old index `(owner_id, bmr_number)`; new `(owner_id, bmr_number_key)` — the key can only *merge* distinct values (whitespace/case variants), never split. On all-numeric existing data, `key = upper(bmr_number)` and the constraint set is equivalent.
- **Sequence:** unchanged; not owned by the column; default still allocates from it. Manual legacy numbers (`315/1908`) bypass the sequence entirely.
- **No views/FKs beyond the three listed** (catalog-checked in the draft's precondition queries — C until executed).

## 5. Ordering and rollback

Position: first of the series (00083 depends on text storage). Full script: `drafts/rollback/00082_rollback.sql`.

- **Safe window:** while every stored value is numeric: `alter column bmr_number type integer using bmr_number::integer`, restore `default nextval('public.bmr_number_seq')`, drop shape constraint + key column, recreate old per-user index and the three views, restore integer-locals RPCs.
- **Point of no return:** once a non-numeric value (`315/1908`) is stored, the type rollback is lossy — a cast back to integer throws and any workaround would corrupt the identifier. Rollback then means restoring the pre-migration `pg_dump` (taken per README §4) or keeping the text column and reverting only application code. Legacy values are never silently dropped.

## 6. Regression tests

Draft suite `drafts/tests/00082_bmr_number_text_test.sql` (16 assertions) covers: existing numeric values become text unchanged (`101` → `101`); same owner/relationship/ids preserved; manual `315/1908` and `0042` stored exactly with correct keys; whitespace-variant conflict; per-owner duplicate rules (conflict same owner, allowed across owners); auto-numbering skips manual keys; 4-arg `create_bmr` still works; guard still blocks `bmr_number` mutation; the three views compile and return text; `record_payment`/`cancel_bmr`/charge/correction/land-registration RPCs still run; staff direct-write of `bmr_number` still denied. Existing suites (esp. `personal_erp_bmr_numbering_test.sql`, `bmr_test.sql`, `concurrency_bmr_test.sql`, `company_isolation_test.sql`) must pass unchanged — they run unmodified in the same harness.

## 7. Evidence classification

- **(A) Verified:** every current-state fact in §1 with file:line; the view bodies read in full; `create_bmr`/`generate_installments` bodies read in full; the 176-reference TS surface mapped.
- **(B) Automated results:** none yet. The draft test suite has never been executed; the existing suite was not re-run in this session. First run happens after G1 approval.
- **(C) Untested assumptions:** (1) the nine mechanical RPC rewrites compile and behave identically — asserted by plan-level reading, verified only at apply time; (2) `generated always as` key build performs acceptably on realistic volumes (tiny data, low risk); (3) no other object (e.g. a future migration) depends on the integer type — catalog precondition queries in the draft enforce this at apply time and abort if violated.
