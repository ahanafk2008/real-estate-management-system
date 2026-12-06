# Legacy schedule plan — headers first, installments staged

**Status: PROPOSED / NOT IMPLEMENTED. No schema, code, or business record has been changed.**
**Decision requested: approve a header-only `LEGACY_PENDING` mode and a separate staging layer for the historical schedule.**

## 1. The blocker

The approved import order is: customers → project/properties → BMR headers + booking amounts → then historical installments/payments after review.

The current schema cannot create a BMR header without a schedule:

```sql
-- public.bmr_accounts (00006)
installment_count int not null default 50 check (installment_count between 1 and 50),
installment_amount numeric(14, 2) not null check (installment_amount > 0)
```

`create_bmr` always inserts `installment_count = 50` and generates 50 `installments` rows. There is no “header only” path.

The source cannot be forced into that shape:

- Variable amounts per row (e.g. BMR 107: 6,000 / 3,000 / 27,000 / 19,000).
- Grouped ranges (e.g. `17-50`, `12-20`, `01-04.5`).
- Fractional ranges (BMR/TMR 315: `01-04.5`, `05-06.5`).
- Missing ranges (e.g. 7–11 absent; rows stop at 42; rows 19–25 absent).
- Adjustments that are not receipts (forfeiture, refund).
- Uncertain rows and duplicate references.

Creating a 50-row schedule with a single amount would invent money and break the client’s explicit rule: never force historical data into 50 fixed installments, split grouped payments, or invent missing amounts.

## 2. What “headers first” must mean

A BMR header can exist without a schedule if the database explicitly records that its schedule is **not yet imported**. The header carries:

- customer, project, printed BMR/TMR number, status, BMR date;
- booking links and booking-money terms (faithful source amounts);
- **no** `installments` rows;
- a visible `schedule_source = 'LEGACY_PENDING'` marker.

The ledger must not pretend the missing schedule is zero debt. It should label the account as incomplete and show a separate “source schedule staged, not yet verified” panel. Official totals must exclude the unimported schedule until it is reviewed.

## 3. Proposed schema changes

A single migration (next free number after `00081`, e.g. `00082_legacy_schedule_mode.sql`; combine with the BMR-number migration only if reviewed together):

### 3.1 `bmr_accounts`

```sql
alter table public.bmr_accounts
  add column schedule_source text not null default 'GENERATED'
  check (schedule_source in ('GENERATED', 'LEGACY_PENDING', 'LEGACY_IMPORTED'));

alter table public.bmr_accounts
  alter column installment_count drop not null,
  alter column installment_amount drop not null;

alter table public.bmr_accounts
  add constraint bmr_schedule_terms
  check (
    (schedule_source = 'GENERATED'
      and installment_count is not null
      and installment_amount is not null
      and installment_amount > 0)
    or schedule_source in ('LEGACY_PENDING', 'LEGACY_IMPORTED')
  );
```

- Existing rows default to `GENERATED` and keep their 50 × amount terms unchanged.
- `LEGACY_PENDING` rows have `installment_count = null`, `installment_amount = null`, and no `installments` rows.
- `LEGACY_IMPORTED` is reserved for a future reviewed schedule import; it still does not require the single fixed amount because the official rows carry the amounts.

### 3.2 Header creation RPC

```sql
create or replace function public.create_legacy_bmr_header(
  p_customer_id uuid,
  p_project_id uuid,
  p_bmr_number text,
  p_bmr_date date,
  p_actor_id uuid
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
begin
  v_actor := public.require_company_member(p_actor_id);
  -- ownership checks for customer/project, active project, live customer
  -- validate p_bmr_number exactly as create_bmr does (trim outer spaces,
  -- 1-40 chars, no control chars, duplicate key per owner)
  insert into public.bmr_accounts
    (project_id, customer_id, bmr_number, status, owner_id,
     schedule_source, installment_count, installment_amount, generated_at)
  values
    (p_project_id, p_customer_id, v_number, 'ACTIVE', v_actor,
     'LEGACY_PENDING', null, null,
     coalesce(p_bmr_date::timestamptz, now()))
  returning id into v_bmr_id;

  insert into public.ownership_history
    (bmr_id, owner_customer_id, valid_from, valid_to, reason, performed_by)
  values (v_bmr_id, p_customer_id, now(), null, 'initial', v_actor);

  perform public.write_audit(
    v_actor, 'CREATE', 'bmr_accounts', v_bmr_id,
    'Legacy BMR ' || v_number || ' created with schedule pending',
    null,
    jsonb_build_object(
      'bmr_number', v_number,
      'schedule_source', 'LEGACY_PENDING',
      'project_id', p_project_id,
      'customer_id', p_customer_id,
      'status', 'ACTIVE'
    )
  );
  return v_bmr_id;
end $$;
```

- ADMIN/company-member rule: use the same `require_company_member` wall as `create_bmr`; the import trigger itself should be ADMIN-only (see the staging plan).
- `generated_at` is set to the source BMR/booking date where available, so the “Opened” date is faithful. If the source has no date, use `now()` and flag it.

### 3.3 Guards and dependent functions

| Object | Change |
|---|---|
| `bmr_accounts_guard` | Continue to block changes to `bmr_number`, `generated_at`, `installment_count`, `installment_amount`. Add `schedule_source` to the protected set, allowing only `LEGACY_PENDING → LEGACY_IMPORTED` through a dedicated reviewed RPC. |
| `generate_installments` | Reject `schedule_source <> 'GENERATED'` with “legacy schedule is pending; import the reviewed schedule first”. |
| `correct_bmr_financials` | Reject `LEGACY_PENDING` (no schedule to correct) or handle null terms explicitly. Do not let it invent installments. |
| early settlement / schedule editing RPCs | Reject `LEGACY_PENDING` until the schedule is imported. |
| `cancel_bmr` | Allowed; it voids zero-paid installments (there are none) and records the cancellation. |
| `link_plot_to_bmr` | Allowed; booking terms are faithful and do not require a schedule. |
| `v_bmr_ledger` | Add `schedule_source`; keep all existing calculations. For `LEGACY_PENDING`, `installments_payable = 0` and `total_payable` includes only booking/dev/registration terms. The view must expose the marker so the UI can warn. |
| `v_installments_with_payment_state` | Returns no rows for a pending header; no change beyond the text BMR number from the other plan. |
| PDFs / exports / BMR header | Show “Legacy schedule pending” instead of `null x`; do not print a contract value as if it were complete. |

## 4. Staging the schedule

Schedule rows live in the same generic `import_records` table as every other source row (see `staging-import-plan.md`), never in official `installments`. A typed view presents them for review:

```sql
create view public.v_import_schedule_rows
with (security_invoker = true)
as
select
  r.id,
  r.batch_id,
  r.import_ref,
  r.parent_ref                                as bmr_import_ref,
  r.created_entity_id                         as bmr_id,
  (r.payload ->> 'range_start')::numeric(8,2) as range_start,
  (r.payload ->> 'range_end')::numeric(8,2)   as range_end,
  (r.payload ->> 'amount')::numeric(14,2)     as amount,
  r.payload ->> 'method_raw'                  as method_raw,
  r.payload ->> 'reference_raw'               as reference_raw,
  r.payload ->> 'bank_raw'                    as bank_raw,
  r.payload ->> 'date_raw'                    as date_raw,
  (r.payload ->> 'date_iso')::date            as date_iso,
  r.payload ->> 'imr_raw'                     as imr_raw,
  r.source_pages[1]                            as source_page,
  r.source_row_ref,
  r.payload ->> 'raw_text'                    as raw_text,
  r.flags,
  r.status,
  r.created_at,
  r.updated_at
from public.import_records r
where r.entity_type = 'SCHEDULE_ROW';
```

- `range_start` / `range_end` are numeric so `1` and `4.5` are both representable. The printed text is also kept in `raw_text`; do not derive a count, split the range, or divide the amount.
- `amount` is the printed amount for the whole range, not a per-installment amount.
- `flags` carries `fractional_installment`, `grouped_range`, `missing_date`, `missing_range_7_11`, `source_note_400_short`, `not_a_receipt`, `handwritten`, `duplicate_reference`, etc.
- `status` is the review workflow (`STAGED`, `VERIFIED`, `APPROVED`, `DEFERRED`, `REJECTED`). Only `APPROVED` rows may be considered for a future official import; staged/verified rows never touch the ledger.
- RLS follows `import_records`: ADMIN-only for write/approval.
- No FK from `installments` to `import_records`. Keeping the two layers separate prevents a staged amount from being mistaken for an official obligation.

### 4.1 Grouped/fractional rows

A row like `01-04.5 = 25,200` stays one row with `range_start=1`, `range_end=4.5`, `amount=25200`. Do not create 8 half-installments or 4.5 rows. A future reviewed importer can decide whether to represent it as a group or allocate it across official installments; that decision is out of scope now.

### 4.2 What the UI shows

- BMR header: a warning pill “Legacy schedule pending” and a note: “The printed historical schedule is staged but not yet verified. Totals exclude installments.”
- Installments tab: empty state with the count of staged rows for this BMR and a link to the review screen (ADMIN only). No “Generate schedule” button.
- Financial tab: booking and other official terms as usual; a separate “Source schedule (unverified)” panel with range, amount, date, method, IMR, page, and flags. This panel is read-only and visually distinct from the ledger.
- PDF: “Schedule: pending historical import” and a footnote that the total excludes installments.
- Exports: include `schedule_source` and blank `installment_count`/`installment_amount` for pending rows; never print 0 as if it were the schedule.

## 5. Official import options

### Option A — headers + bookings only, all schedule rows staged (recommended now)

- Create the 8 headers with `LEGACY_PENDING`.
- Link the 9 plots and booking terms.
- Stage all 171 payment-table rows (79 certain, 92 uncertain) in `import_records` / `v_import_schedule_rows`.
- Create **zero** official `installments` and **zero** `payments`.
- Ledger shows booking terms only, clearly marked incomplete.
- This matches “headers first, payments deferred” and avoids inventing or splitting anything.

### Option B — reviewed partial official schedule (future)

- After manual review, import only rows that are single-integer, confirmed, and unambiguous as official `installments`.
- Keep grouped/fractional rows in `import_records` / `v_import_schedule_rows` until a group model is approved.
- Set `schedule_source='LEGACY_IMPORTED'` and show “partial historical schedule” if any rows remain staged.
- This changes ledger totals and must be separately approved and reconciled.

### Option C — extend `installments` to variable/fractional ranges

- Add `range_start`/`range_end`/`source_amount` or a new schedule table that the allocation logic understands.
- Requires changes to `apply_allocation_plan`, `early_settlement`, ledger views, and payment allocation semantics.
- Largest risk; not recommended in this phase.

## 6. Import sequence with this plan

1. Create customers (8).
2. Create the approved project and 9 properties.
3. Create 8 `LEGACY_PENDING` BMR headers with exact printed numbers.
4. Link each property with its source booking date and booking amount (`bmr_properties.booking_money_amount`; `booking_money_received = 0` because receipt is not established).
5. Stage all 171 payment rows in `import_records` (`entity_type='SCHEDULE_ROW'`) with page/row refs and flags.
6. Reconcile counts: 8 customers, 1 project, 9 properties, 8 headers, 8 links, 0 official installments, 0 payments, 171 staged rows.
7. Do not run `generate_installments`, `correct_bmr_financials`, or any allocation RPC for these accounts.

## 7. Tests

### 7.1 Schema/function tests

1. Existing generated BMRs keep `installment_count=50`, `installment_amount`, and 50 rows.
2. `create_legacy_bmr_header` creates a header with null terms and `LEGACY_PENDING`.
3. No `installments` rows are created by the legacy header RPC.
4. `generate_installments` rejects a pending header.
5. `correct_bmr_financials` rejects a pending header.
6. `link_plot_to_bmr` succeeds on a pending header and records booking terms.
7. `cancel_bmr` works on a pending header; no negative balances.
8. `v_bmr_ledger` exposes `schedule_source`; `installments_payable=0` for pending; `total_payable` includes booking only.
9. Existing views/functions still compile after nullable terms.
10. RLS: only the owner/company can see the header; staging is ADMIN-only.

### 7.2 UI tests

- BMR detail shows “Legacy schedule pending”, not “null installments”.
- Installments tab shows the staged-row count and no generate action.
- Financial tab separates official totals from the unverified source panel.
- PDF/export show the pending label and no fabricated schedule.
- Existing generated BMR pages are unchanged.

### 7.3 Reconciliation

- Booking terms sum 145,000 BDT for the 8 ready accounts.
- Staged rows 171; certain 79; uncertain 92.
- Official payments 0; official installments 0.
- No staged amount appears in `total_paid`, `total_payable`, or `remaining`.

## 8. Rollback

- Before any legacy header exists: drop `schedule_source`, restore `not null` on the two term columns, drop the new RPC/table. Safe.
- After legacy headers exist: restoring `not null` is impossible without inventing terms. Restore the pre-migration backup, or keep the columns and revert only the application changes. Document that legacy headers are intentionally incomplete.
- Staging rows are disposable only after export/review; do not delete them silently.

## 9. Risks and questions

| Risk / question | Proposed handling |
|---|---|
| Ledger looks like the account owes only the booking amount | Prominent “schedule pending” warning; totals labeled incomplete; no final balance shown. |
| Users might try to record payments against a pending schedule | Block payment allocation to pending headers, or allow only booking/dev-charge allocations with a warning. Decide. |
| Cancellation/refund of a pending account | Cancel is allowed; refunds of booking money require a received payment, which does not exist yet. Hold refunds until schedule/receipt review. |
| `correct_bmr_financials` with null terms | Reject for pending headers; do not synthesize a schedule. |
| Future schedule import | Separate reviewed design; keep staged rows and source refs. |
| Existing 50-installment accounts | Unchanged; `GENERATED` is the default and the guard still protects terms. |

## 10. Approval requested

1. Approve `LEGACY_PENDING` header mode with nullable `installment_count` / `installment_amount`, no `installments` rows, and a visible pending marker.
2. Approve the generic `import_records` staging layer (and its `v_import_schedule_rows` projection) for all 171 rows (79 certain, 92 uncertain); no official schedule import now.
3. Confirm that a pending BMR’s ledger may show only booking/dev/registration terms, clearly marked incomplete.
4. Decide whether payments/allocations should be blocked entirely for pending headers, or allowed only for booking/dev/registration terms.
5. Confirm the future schedule path (Option B after review; Option C only with a separate financial-design approval).

No implementation will start until these are answered.
