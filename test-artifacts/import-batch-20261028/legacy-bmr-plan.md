# Legacy BMR number plan — manual entry with exact preservation

**Status: PROPOSED / NOT IMPLEMENTED. No schema, code, or business record has been changed.**
**Decision requested: approve the storage model and the smallest safe migration before implementation.**

## 1. Requirement being implemented

Authorized users must be able to enter an existing printed BMR/TMR number when creating or importing a legacy account. The number must be preserved exactly, including slashes, spaces, leading zeros, and Bengali digits where present, and must be usable to find and manage the account. New accounts must still be able to receive an automatically generated number.

Examples that must work:

| Printed number | Must not become |
|---|---|
| `315/1908` | `315` or `1908` |
| `155/1912` | `155` or `1912` |
| `1929` | `1929` (already numeric, but stored as text) |
| `0042` (future) | `42` |
| `৩১৫/১৯০৮` (future, if printed that way) | `315/1908` |

The last row is important: the stored value is the source value. The system may use a normalized *key* for duplicate checks and search, but it must not rewrite the displayed/stored number.

## 2. Current implementation audit

### 2.1 Schema and constraints

- `public.bmr_accounts.bmr_number` is `integer not null default nextval('public.bmr_number_seq')` (`supabase/migrations/00006_bmr_accounts.sql`).
- `public.bmr_number_seq` starts at 100, increments by 1, no max (`00003_sequences.sql`).
- Per-owner uniqueness: `uq_bmr_number_per_user` on `(owner_id, bmr_number)` (`00028_unique_constraints_per_user.sql`).
- Immutability: `bmr_accounts_guard()` rejects any change to `bmr_number`, `generated_at`, `installment_count`, or `installment_amount` (`00011_triggers.sql`, redefined in `00021`, `00047`, `00070`).
- `owner_id` is the workspace/company scope used by RLS and the uniqueness rule.

**Consequence:** the current column cannot store `315/1908` or preserve leading zeros. A manual entry feature is impossible without a type/storage change.

### 2.2 Write path

Latest `create_bmr` is in `00070_company_staff_normal_operations.sql`:

```sql
create_bmr(p_customer_id uuid, p_project_id uuid, p_installment_amount numeric, p_actor_id uuid)
```

- Always inserts `installment_count = 50` and generates 50 installment rows.
- Lets the column default allocate `bmr_number`.
- Reads the generated number back into an `integer` variable for the audit message.

No RPC accepts a caller-supplied BMR number. The create wizard (`components/bmr/create-wizard.tsx`) has no BMR-number field; `/bmrs/new` only selects customer, project, and installment amount.

### 2.3 Read/display paths

A repository scan found:

- **175 `bmr_number` references in 56 TS/TSX files.**
- **138 `bmrNumber` references in 52 TS/TSX files.**
- 11 direct `.eq("bmr_number", …)` filters in repositories.
- 3 views that expose `bmr_number`:
  - `v_bmr_ledger` (latest definition in `00039_financial_corrections.sql`)
  - `v_installments_with_payment_state` (`00050_extend_installments_view.sql`)
  - `v_development_charges_with_payment_state` (`00051_development_charges_payment_state_view.sql`)
- SQL functions that select `bmr_number` into an integer variable. The latest definitions that must be updated are:
  - `create_bmr` (`00070`)
  - `record_payment` (`00070`)
  - `cancel_bmr` (`00076`)
  - `create_development_charge` / `edit_development_charge` (`00070`)
  - `create_registration_charge` / `edit_registration_charge` (`00070`)
  - `void_registration_charge` (`00058`)
  - `edit_bmr_property_booking_money` (`00070`)
  - `edit_installment_schedule` (`00070`)
  - `correct_bmr_financials` (`00070`)
  - `create_land_registration` (`00070`)
- Search is numeric-only today:
  - `lib/repositories/ledger.repository.ts` treats only `/^\d+$/` as a BMR number.
  - `lib/repositories/globalSearch.repository.ts::numericBmrQuery` returns `number | null` and only parses digits.
  - `lib/repositories/property.repository.ts` has the same numeric-only branch.
  - `lib/repositories/landRegistration.repository.ts`, `refund.repository.ts`, `devCharge.repository.ts`, `payment.repository.ts`, and `registrationCharge.repository.ts` compare against numeric values.
- Display surfaces already interpolate the value as text (`BMR {bmr.bmr_number}`, PDFs, CSV exports, notifications), so they will show a text value unchanged once the type changes.

### 2.4 What is already safe

- `bmr_number` is not the primary key; the UUID `id` remains the operational key.
- Existing numeric values are unique per owner, so a text conversion cannot create a duplicate by itself.
- The immutability guard compares values, not types; it will keep working with text.
- PDFs, CSVs, notifications, and activity messages concatenate the value; they do not do arithmetic on it.

## 3. Options

### Option A — single `bmr_number text` column (recommended)

Change `bmr_accounts.bmr_number` from `integer` to `text`, keep the sequence as the auto-number source, and let `create_bmr` accept an optional text number.

**Advantages**
- One canonical identifier. The printed number *is* the BMR number everywhere.
- Exact preservation is trivial: no hidden secondary number.
- Search, PDFs, exports, notifications, and audit messages all use the same value.
- Duplicate checks can use a normalized key without altering the stored value.
- New accounts can still auto-generate (`nextval(...)::text`).

**Costs**
- Type changes propagate to 3 views and ~10 SQL functions; views must be dropped/recreated.
- Type annotations in ~56 TS/TSX files change from `number` to `string`; most are mechanical.
- List ordering must stop assuming numeric order.

### Option B — keep `integer` and add `legacy_bmr_number text`

Keep the generated integer as an internal key; add a nullable text column for the printed number. Display/search prefer the legacy value when present.

**Advantages**
- Smaller immediate type blast radius.
- Existing numeric ordering and arithmetic assumptions remain.

**Costs**
- Two identifiers. Every display, search, PDF, export, notification, and audit path must use `coalesce(legacy_bmr_number, bmr_number::text)`; missing one silently shows the wrong number.
- Legacy accounts still consume a generated sequence number, which conflicts with the client's statement that requiring generated numbers for every imported account is impractical.
- Duplicate rules must cover both fields; imports and UI need conflict handling for each.
- The preserved number is not the operational key unless every path is changed anyway.

### Option C — keep `integer`, reject non-numeric numbers

Not viable: it cannot represent `315/1908` or `155/1912`, and it would force the client to abandon printed identifiers.

## 4. Recommendation

**Adopt Option A: one text `bmr_number` column.** It is the smallest *correct* model. Option B looks smaller at the column level but requires the same breadth of display/search changes plus a second identifier and a hidden sequence number, which is more error-prone and does not meet the requirement as directly.

The migration should be a single reviewed SQL migration (next free number after `00081`, i.e. `00082_bmr_number_text.sql`), applied only after a database backup and a dry-run on a local copy.

## 5. Proposed storage and validation rules

### 5.1 Stored value

- Column: `bmr_number text not null`.
- Preserve the caller's value exactly after trimming **outer** whitespace only.
- Reject empty/whitespace-only values.
- Maximum 40 characters.
- Reject control characters; allow letters, digits (Western or Bengali), `/`, `\`, `-`, `_`, `.`, and internal spaces.
- Do **not** convert Bengali digits to Western digits.
- Do **not** strip leading zeros.
- Do **not** remove slashes or spaces inside the value.

### 5.2 Duplicate key

Add a generated, stored key for conflict detection:

```sql
alter table public.bmr_accounts
  add column bmr_number_key text
  generated always as (
    upper(regexp_replace(btrim(bmr_number), '\s+', '', 'g'))
  ) stored;
```

- `315/1908`, `315 / 1908`, and ` 315/1908 ` share the same key and conflict.
- The stored `bmr_number` remains exactly as entered.
- Bengali and Western digit forms remain distinct keys. If the business wants `৩১৫/১৯০৮` to conflict with `315/1908`, that is a separate normalization decision; do not do it silently.

Replace the old index:

```sql
drop index if exists public.uq_bmr_number_per_user;
create unique index uq_bmr_number_key_per_user
  on public.bmr_accounts (owner_id, bmr_number_key);
```

The old exact-value index is redundant because the key index subsumes it.

### 5.3 Automatic numbering

- Keep `public.bmr_number_seq` unchanged.
- Column default becomes `(nextval('public.bmr_number_seq')::text)`.
- If `create_bmr` is called without a number, loop `nextval` until the generated text does not collide with an existing key for that owner. This lets a manual `101` coexist with automatic generation (the sequence skips 101 for that owner).
- Manual numbers do not consume the sequence.
- Concurrency is protected by the unique index; a race raises `23505`, mapped to `CONFLICT` with a clear message.

### 5.4 Immutability and correction

- Keep `bmr_number` immutable after creation, matching the current guard.
- A typo therefore cannot be fixed by editing the field. Two options:
  - **Recommended for Phase 1:** require a controlled ADMIN-only correction RPC (`correct_bmr_number`) that validates the new value, checks duplicates, writes an audit entry with old/new values, and is blocked once payments/refunds exist. This is extra scope; decide whether to include it now.
  - **Defer:** treat a wrong number as a manual data-repair task with a reviewed SQL script. Less user-friendly but smaller.
- Do not silently reassign an existing BMR number.

## 6. Migration design (`00082_bmr_number_text.sql`)

The migration must run in one transaction. Sketch:

```sql
begin;

-- 1. Fail fast if any existing value cannot be represented as text.
--    (integer -> text always can; this is a guard for future reruns.)
do $$
begin
  if exists (select 1 from public.bmr_accounts where bmr_number is null) then
    raise exception 'bmr_accounts.bmr_number contains NULL';
  end if;
end $$;

-- 2. Drop dependent views (they reference the column type).
drop view if exists public.v_bmr_ledger;
drop view if exists public.v_installments_with_payment_state;
drop view if exists public.v_development_charges_with_payment_state;

-- 3. Change the column without rewriting values.
alter table public.bmr_accounts alter column bmr_number drop default;
alter table public.bmr_accounts
  alter column bmr_number type text using bmr_number::text;
alter table public.bmr_accounts
  alter column bmr_number set default (nextval('public.bmr_number_seq')::text);

-- 4. Add shape checks + duplicate key.
alter table public.bmr_accounts
  add constraint bmr_number_shape
  check (
    bmr_number = btrim(bmr_number)
    and char_length(bmr_number) between 1 and 40
    and bmr_number !~ '[[:cntrl:]]'
  );

alter table public.bmr_accounts
  add column bmr_number_key text
  generated always as (
    upper(regexp_replace(btrim(bmr_number), '\s+', '', 'g'))
  ) stored;

drop index if exists public.uq_bmr_number_per_user;
create unique index uq_bmr_number_key_per_user
  on public.bmr_accounts (owner_id, bmr_number_key);

-- 5. Recreate the three views with bmr_number text and bmr_number_key
--    exposed where useful. Keep every existing column and calculation.
--    (Use the latest definitions from 00039, 00050, 00051.)

commit;
```

Important details:

- `alter column type` cannot run while a view depends on the column; the drops are mandatory.
- The old unique index is rebuilt automatically by the type change, then replaced by the key index.
- `generated always as` requires an immutable expression; `btrim`, `regexp_replace`, and `upper` are immutable in PostgreSQL.
- Recreate the views with `security_invoker = true` and the same grants as the originals.
- Add `bmr_number_key` and `generated_at` to `v_bmr_ledger` if list ordering will use them.
- Do not use `cascade`; list and verify every dependent object explicitly.

## 7. RPC changes

### 7.1 `create_bmr`

New signature (drop the old 4-argument function first so there is no overload ambiguity):

```sql
drop function public.create_bmr(uuid, uuid, numeric, uuid);

create or replace function public.create_bmr(
  p_customer_id uuid,
  p_project_id uuid,
  p_installment_amount numeric,
  p_actor_id uuid,
  p_bmr_number text default null
) returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_actor uuid;
  v_bmr_id uuid;
  v_number text;
  v_key text;
  ...
begin
  v_actor := public.require_company_member(p_actor_id);
  -- existing ownership / amount / project checks ...

  if p_bmr_number is null then
    loop
      v_number := nextval('public.bmr_number_seq')::text;
      v_key := upper(regexp_replace(v_number, '\s+', '', 'g'));
      exit when not exists (
        select 1 from public.bmr_accounts
         where owner_id = v_actor and bmr_number_key = v_key
      );
    end loop;
  else
    v_number := btrim(p_bmr_number);
    if char_length(v_number) not between 1 and 40 then
      raise exception 'create_bmr: BMR number must be 1-40 characters';
    end if;
    if v_number ~ '[[:cntrl:]]' then
      raise exception 'create_bmr: BMR number contains control characters';
    end if;
    v_key := upper(regexp_replace(v_number, '\s+', '', 'g'));
    if exists (
      select 1 from public.bmr_accounts
       where owner_id = v_actor and bmr_number_key = v_key
    ) then
      raise exception 'create_bmr: BMR number % already exists', v_number
        using errcode = '23505';
    end if;
  end if;

  insert into public.bmr_accounts
    (project_id, customer_id, installment_count, installment_amount,
     status, owner_id, bmr_number)
  values
    (p_project_id, p_customer_id, 50, p_installment_amount,
     'ACTIVE', v_actor, v_number)
  returning id into v_bmr_id;

  -- existing 50-installment loop, ownership history, audit ...
  -- audit message uses v_number (text) unchanged
  return v_bmr_id;
end $$;
```

- Existing 4-argument callers continue to work through the default.
- `p_bmr_number => null` means automatic.
- A manual number is stored exactly; only outer whitespace is trimmed.
- The duplicate check is a friendly pre-check; the unique index is the race-proof backstop. Catch `unique_violation` and re-raise with a clear message if desired.

### 7.2 Other functions

Change every `v_number integer` that receives `bmr_number` to `v_number text` (or `%type`). The current definitions to update are listed in §2.3. This is mechanical but must be done in the latest definition, not by editing historical migrations.

`record_payment`, `cancel_bmr`, the charge functions, `edit_installment_schedule`, `correct_bmr_financials`, and `create_land_registration` only concatenate or compare the value. Audit JSON keys can remain `bmr_number`; the JSON value becomes a string.

### 7.3 Type generation

Regenerate `lib/supabase/types.ts` after the migration. Update:

- `bmr_accounts.Row/Insert/Update.bmr_number: string`
- `v_bmr_ledger.Row.bmr_number: string`
- `v_installments_with_payment_state.Row.bmr_number: string | null`
- `v_development_charges_with_payment_state.Row.bmr_number: string | null`
- Any function return types that expose the number.

## 8. Application changes

### 8.1 Repositories and services

| Area | Change |
|---|---|
| `lib/repositories/bmr.repository.ts` | `CreateBmrParams.bmrNumber?: string`; pass `p_bmr_number`; types become string. |
| `lib/services/bmr.service.ts` | `CreateBmrInput.bmrNumber?: string`; validate optional string (1–40, no control chars); pass through. |
| `app/actions/bmr.ts` | Accept the optional field; keep structured `ActionResult` errors. |
| `components/bmr/create-wizard.tsx` | Add optional "Existing BMR number" field with helper text; blank = auto-generate; show conflict error; include it in Review. |
| `lib/repositories/ledger.repository.ts` | Remove numeric-only branch; exact key search first, then partial text search, then customer name. Order by `generated_at desc` (add to view) or text `bmr_number`. |
| `lib/repositories/globalSearch.repository.ts` | Replace `numericBmrQuery` with a text query; exact `bmr_number_key` match, then partial `ilike`; change `sortKey`/types to string; order by `created_at`. |
| `lib/repositories/property.repository.ts` | BMR branch no longer requires digits; exact key match, then fall back to plot/customer search. |
| `lib/repositories/landRegistration.repository.ts` | `.eq("bmr_number", …)` → `.eq("bmr_number_key", normalized)` or `.ilike`. |
| `lib/repositories/refund.repository.ts` | Same. |
| `lib/repositories/devCharge.repository.ts` | Same. |
| `lib/repositories/payment.repository.ts` | Same; picker types become string. |
| `lib/repositories/registrationCharge.repository.ts` | Same. |
| `lib/repositories/installment.repository.ts` | Filter/order by text; types become string. |
| `lib/services/search.service.ts` | `bmr_number` field kind `"number"` → `"identifier"`/`"text"`; scoring must not coerce to number. |
| `lib/services/pdf.service.ts` | `String(bmr.bmr_number)` already safe; remove any numeric assumptions. |
| `lib/repositories/export.repository.ts` | CSV values already strings; sort/columns keep exact text. |
| `lib/services/notification-producers.ts` | `bmrNumber?: string`. |
| `lib/audit-enrichment.ts`, `lib/activity-display.ts` | Types become string; display unchanged. |
| `components/**` | All `bmrNumber: number` / `bmr_number: number` props and state become string. Grep list in §2.3. |

### 8.2 UI behavior

- The create wizard shows an optional field:
  - Label: "Existing BMR number (optional)" / "পুরোনো BMR নম্বর (ঐচ্ছিক)".
  - Helper: "Leave blank to generate automatically. Preserve slashes and leading zeros."
  - Placeholder: `e.g. 315/1908`.
  - Max length 40; trim outer spaces on submit; never rewrite the value.
- The Review step shows the exact value that will be stored, or "Will be generated automatically".
- On conflict, show the existing BMR link (within the same owner scope) and ask for a different number. Do not expose other owners' data.
- The BMR detail header and list show the exact value; no `Number()` conversion.
- If a legacy account has no schedule (see `legacy-schedule-plan.md`), show "Legacy schedule pending" instead of `null installments`.

## 9. Search and ordering behavior

Target behavior:

| Query | Result |
|---|---|
| `315/1908` | Exact BMR 315/1908. |
| `BMR 315/1908` | Same (prefix stripped). |
| `315` | Partial matches (315/1908) and exact numeric 315 if present. |
| `0042` | Exact 0042, not 42. |
| `৩১৫/১৯০৮` | Exact Bengali-digit value if stored that way; not silently mapped to 315/1908. |
| `Rahman` | Customer-name matches, as today. |
| `BMR 101` | Exact 101. |

Ordering:

- Lists: newest first by `generated_at desc`; this matches the old sequence order for existing data and avoids lexicographic surprises.
- Exports: sort by `bmr_number` text for stable, reviewable output; document that this is lexicographic.
- Do not use `Number(bmr_number)` anywhere.

## 10. Test plan

### 10.1 Migration tests (local fixture / reviewed SQL)

1. Existing numeric BMR `101` becomes text `"101"` and displays unchanged.
2. Existing rows keep the same `owner_id`, `id`, status, terms, and relationships.
3. Manual `315/1908` stores exactly; `bmr_number_key = "315/1908"`.
4. Manual `0042` stores exactly; key `"0042"`; does not become `42`.
5. Manual `315 / 1908` conflicts with `315/1908` (key normalization).
6. Duplicate exact value in the same owner conflicts; same value in a different owner is allowed if the scope is per owner.
7. Automatic creation after manual `100`/`101` skips those values for that owner and still succeeds.
8. `create_bmr` with 4 arguments still works (default parameter).
9. `bmr_accounts_guard` still rejects changing `bmr_number` after creation.
10. All three views return text and preserve every existing calculation.
11. `record_payment`, `cancel_bmr`, charge functions, `correct_bmr_financials`, and `create_land_registration` still compile and run.
12. Search by exact, partial, prefixed, and Bengali-digit values behaves as §9.
13. PDFs, CSV exports, notifications, and activity messages show the exact value.

### 10.2 UI tests (Playwright, safe fixture)

- Create with blank number → auto number appears.
- Create with `315/1908` → detail shows `315/1908`; search finds it.
- Create with `0042` → detail shows `0042`.
- Duplicate `315 / 1908` → inline conflict, no record created.
- Existing BMR number cannot be edited in the UI.
- No console errors; mobile layout of the new field remains usable.

### 10.3 Regression

- Existing `tests/*-mobile.spec.ts` suite still passes with the default English locale.
- Financial totals, PDFs, and exports are unchanged for existing BMRs.

## 11. Rollback

- **Before any non-numeric value is stored:** reverse the type change (`text` → `integer using bmr_number::integer`), restore the old default and index, recreate the old views/functions. This is safe because all values are numeric.
- **After a non-numeric value is stored:** a type rollback is lossy. Restore the pre-migration database backup, or keep the text column and roll back only the application changes. Do not silently drop the legacy values.
- The migration should be applied to a local copy first, with a row-count/checksum comparison before and after.

## 12. Risks and open questions

| Risk / question | Proposed handling |
|---|---|
| Text ordering differs from numeric ordering | Order lists by `generated_at desc`; document export ordering. |
| Manual number collides with a future auto number | Auto-generation loop skips used keys per owner. |
| Typos cannot be edited | Decide whether to add an ADMIN-only audited correction RPC now or defer. |
| Bengali vs Western digit duplicates | Keep them distinct by default; confirm if the business wants them treated as the same number. |
| Existing customers/BMR numbers must not change | Backfill is `integer::text`, so `101` becomes `"101"`; no value, owner, or relationship changes. |
| Scope of uniqueness | Current scope is `owner_id` (workspace/company). Confirm this is the intended business scope. |
| Number length | 40 characters is proposed; confirm the longest real printed number. |

## 13. Approval requested

1. Approve **Option A: single text `bmr_number` column** (recommended), or choose Option B.
2. Approve the duplicate rule: same owner + whitespace-insensitive, case-insensitive key; exact stored value preserved.
3. Approve the optional manual field in the create wizard, with blank = auto-generate.
4. Decide whether to include the ADMIN-only audited correction RPC in this phase.
5. Confirm the uniqueness scope (`owner_id` / company) and the 40-character limit.

No implementation will start until these are answered and the migration is reviewed.
