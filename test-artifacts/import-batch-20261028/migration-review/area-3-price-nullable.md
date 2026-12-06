# Area 3 — `properties.price` nullable ("not stated" ≠ 0)

Decision (h), APPROVED IN PRINCIPLE. Draft: `drafts/00084_properties_price_nullable.sql` · Rollback: `drafts/rollback/00084_rollback.sql` · Tests: `drafts/tests/00084_price_nullable_test.sql`

## 1. Current schema and behavior — (A) implemented evidence

| Fact | Reference |
|---|---|
| `price numeric(14, 2) not null default 0 check (price >= 0)` | `supabase/migrations/00005_projects_and_properties.sql:30` |
| Table-level UPDATE grant for `authenticated` restricted to columns `(size, size_unit, price, notes)`; INSERT/DELETE untouched | `supabase/migrations/00047_settlement_cancellation.sql:64` (comment), 204+ |
| **No SQL RPC computes on `properties.price`.** `price` appears in SQL only at: 00005 (column), 00047 (column-grant comment), 00055 (an *error-message string*). The 00055 full-payment guard actually reads `v_bmr_ledger.remaining` | `00055_land_registration_full_payment_guard.sql` — verified this session |
| **No view, sort, or filter orders by price**; no ledger aggregate references it | grep of all migrations (3 files only) |
| PDF service already handles null: `money(amount)` returns `"-"` for null/NaN | `lib/services/pdf.service.ts:28-31`; call sites `:115 money(p?.price ?? null)`, `:295,321,325` |
| **DEFECT FOUND — `formatTaka(null)` returns `"৳0"`, not a dash** | `utils/format.ts:20-23` |
| Consequently `Money` with default `currency=true` renders **`৳0` for a null value** — the `—` path exists only when `currency=false` | `components/ui/money.tsx:34` |
| `AuditLogsTable` money-formats `price` keys via the same `formatTaka` → would show `৳0` for null | `app/(app)/audit-logs/AuditLogsTable.tsx:74` |
| Form/service treat price as required and reject NaN/negative: `Number(input.price)`, `price < 0` check | `lib/services/property.service.ts:23,43-44,76,91-92` |
| Other dependents: `property.repository.ts`, `property-edit.tsx`, `components/properties/PropertyForm.tsx` (required field), `property-card.tsx`, `link-property-dialog.tsx` ("Total cost"), `link-plot-form.tsx` (`Number(price) || 0`), `properties/page.tsx`, `properties/[id]/page.tsx`, `projects/[id]/page.tsx`, `export.repository.ts` (`plot_price` CSV), `lib/activity-display.ts:215`, `lib/supabase/types.ts:1476,1494,1512` (`price: number`) | grep, 54 matches |

Consequence: the source PDF states **no plot price**; the current column forces `0`, which asserts a confirmed zero — a value the source does not contain.

## 2. Proposed behavior

- `price numeric(14,2) NULL` — **NULL means "not stated"**; `0` continues to mean a confirmed zero. The `check (price >= 0)` constraint is kept (NULL passes CHECKs by SQL semantics; negative still impossible). The `default 0` is **dropped**: an insert that omits price states "not stated", not "free". Existing rows are **not** backfilled — a stored `0` stays `0` (rewriting it would falsify history; see §4).
- Direct writes stay possible for the granted columns (`updateProperty`), so `price: null` flows through the existing column grant unchanged.
- Application behavior (specified, not yet written — C):
  - `property.service.ts`: `price` optional; empty/omitted → `null`; when present, same `Number`/`>= 0` validation; never coerces null to `0`.
  - `PropertyForm.tsx`: price field optional with "Not stated" affordance; submitted empty → null.
  - Display: `Money` renders `—` for null **before** touching `formatTaka` (fix in `components/ui/money.tsx:34`: `value == null ? "—" : currency ? formatTaka(value) : String(value)`); `AuditLogsTable` null-safe money path; CSV `plot_price` empty for null; PDF already `-`.
  - `link-plot-form.tsx` `Number(price) || 0` and `link-property-dialog.tsx` "Total cost" must distinguish "not stated" from `0` (a plot without a stated price cannot contribute a computed total; show `—`, not `৳0`).
  - **Financial separation:** price is inventory metadata only. No ledger, payable, remaining, settlement, or allocation code reads it (verified §1) — so no financial concept changes.
  - UI test must cover both interface languages (NULL-price rendering identical; labels localized; Western digits untouched).

## 3. Exact affected objects

- **Migration 00084 (three statements):** `alter column price drop default;` `alter column price drop not null;` (CHECK untouched). No view depends on `properties.price` type/nullability in a way that blocks it (no view selects `properties` at all except through joins that expose no price — verified; precondition query in the draft aborts if any view/text column would break).
- **No RLS change** (existing policies in `00022`/`00068` are row-level, column-agnostic; the 00047 column grant already includes `price`).
- **No RPC change** (nothing computes on price).
- **Application files:** the 15 surfaces in §1 + `lib/supabase/types.ts` regeneration (`price: number | null`, Insert/Update `price?: number | null`). The `Money`/`formatTaka` null fix is an app change held until G1 approval — it is price handling, not localization, and is kept out of the i18n workstream.

## 4. Dependency and existing-data analysis

- **Your workspace:** 0 property rows — no data risk in the target account.
- **Docker seed:** properties exist with real prices; they are untouched (still `NOT NULL`-legal values). No backfill anywhere: `0 → NULL` would be a data rewrite requiring its own decision; nothing in this batch needs it.
- **Existing records keep meaning:** any historical `0` (confirmed zero) remains `0`; only *new* omittable inputs produce NULL. This is the conservative direction — the migration widens what can be expressed, never reinterprets what is stored.
- **Interaction with the import:** the 9 staged plots carry `price = NULL` + raw staging provenance; `size`/`size_unit` (katha) are separate columns and unaffected.

## 5. Ordering and rollback

Position: third (independent of 82/83; placed in the single linear series). Full script: `drafts/rollback/00084_rollback.sql`.

- **Safe window:** while no NULL exists: `alter column price set not null; alter column price set default 0;` — restores the exact original definition. Verified reversible by construction.
- **Point of no return:** once a NULL is written, `set not null` fails (and must fail — it would have to invent a value). Recovery = explicitly set prices for the NULL rows (a data decision) or restore the pre-migration backup. Documented limit, not a workaround.

## 6. Regression tests

Draft suite `drafts/tests/00084_price_nullable_test.sql` (10 assertions): existing seeded properties unchanged; insert without price → NULL (and no default `0`); insert with price → stored; negative price still rejected (CHECK); `updateProperty` column grant still permits `price`/`size`/`size_unit`/`notes` and still denies other columns; RLS still scopes reads/writes per owner/company; a `price = 0` row remains expressible (0 ≠ NULL semantics documented). Browser pass after G1: create/edit with empty price shows "Not stated"/`—` in EN and বাংলা; property card, link dialogs, CSV export, PDF, audit-log rendering all null-safe; existing priced plots render unchanged.

## 7. Evidence classification

- **(A) Verified:** column definition (00005:30); the complete SQL `price` surface (3 migrations, none computational — grep + file reads); `money()` null path (pdf.service.ts:28); the `formatTaka(null) → "৳0"` defect (utils/format.ts:20-23 + money.tsx:34); the 54-match TS dependent list.
- **(B) Automated results:** none yet — draft suite never executed; existing suite not re-run this session.
- **(C) Untested assumptions:** (1) the `Money` null fix renders `—` everywhere it is used — code-read certain, browser-verified only after G1; (2) no hidden consumer of `price`'s not-null-ness in generated types (e.g. strict null checks surfacing new TS errors) — enumerated by grep, proven only by `tsc --noEmit` after the change; (3) no view/column dependency blocks the `DROP NOT NULL` — enforced by the draft's precondition query at apply time.
