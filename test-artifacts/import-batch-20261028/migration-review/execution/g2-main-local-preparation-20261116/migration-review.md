# Migration Review: 00088 and 00089

## Overview

Reviewed and applied two forward migrations to the MAIN LOCAL Supabase database:
- `00088_import_account_level_booking_amount.sql` (prerequisite)
- `00089_import_explicit_booking_scope.sql` (depends on 00088)

## Migration 00088: Account-Level Booking Amount

**SHA-256:** `8D53B531D761B696CB1129528AD55B16A717D00A089B52A1D4E0A6AC2D99302A`

### Changes
1. **Schema additions:**
   - `bmr_accounts.booking_money_amount` (numeric(14,2), nullable) - authoritative account-level booking term
   - `bmr_properties.booking_money_amount` made nullable - optional plot-level allocation
   - Constraints to ensure positive amounts when present

2. **Read helpers:**
   - `bmr_booking_money_payable(p_bmr_id)` - returns account amount if set, else sum of plot amounts
   - `bmr_booking_money_allocated(p_bmr_id)` - sum of non-null plot allocations
   - `bmr_booking_money_unallocated(p_bmr_id)` - account amount minus allocated

3. **Guards:**
   - `bmr_property_booking_model_guard` - ensures plot links match BMR's booking model
   - `bmr_account_booking_amount_guard` - prevents account amount falling below allocations/received
   - `payment_allocations_booking_cap_guard` - caps BOOKING allocations at account/plot limits

4. **Function updates:**
   - `link_plot_to_bmr` - allows NULL plot amount for account-level BMRs
   - `apply_import_batch` - multi-plot BOOKING stores amount at account level, NULL on links
   - `apply_allocation_plan` - understands account-level booking ceiling
   - `early_settlement` - single booking plan entry for account-level BMRs

5. **View update:**
   - `v_bmr_ledger` - added `booking_money_account_amount`, `booking_money_model`, `booking_money_allocated`, `booking_money_unallocated`

### Verification
- ✅ Applied successfully to main local DB
- ✅ Recorded in `supabase_migrations.schema_migrations`
- ✅ Existing BMRs unchanged (all have NULL `booking_money_amount`)
- ✅ No business table rows created/modified/deleted
- ✅ New columns and functions present

## Migration 00089: Explicit Booking Money Scope

**SHA-256:** `3B9349702E772C7AD7B70EE02F8D5155C2D14118C370C0824B0142372A1EE986`

### Changes
- Replaces `apply_import_batch` with explicit `booking_money_scope` support:
  - `ACCOUNT` → store amount once on BMR account, NULL on all plot links (even single link)
  - `PLOT` → require exactly one link, legacy plot-level term
  - Omitted → preserve 00088 behavior (multi-link=ACCOUNT, single-link=PLOT)

### Verification
- ✅ Applied successfully to main local DB
- ✅ Recorded in `supabase_migrations.schema_migrations`
- ✅ `apply_import_batch` now has `booking_money_scope` logic
- ✅ Depends correctly on 00088 (uses `booking_money_amount` column)
- ✅ No double counting possible (guards from 00088 enforce)
- ✅ Existing legacy BMRs not silently converted (all have NULL account amount)

## Dependency Verification

| Check | Result |
|-------|--------|
| 00089 depends on 00088 columns/functions | ✅ Yes - uses `bmr_accounts.booking_money_amount`, `link_plot_to_bmr` with NULL |
| 00080-00088 files unchanged | ✅ Verified by SHA-256 |
| ACCOUNT scope works with single link | ✅ 00089 condition: `v_link_count > 1 or v_booking_scope = 'ACCOUNT'` |
| PLOT scope preserves legacy | ✅ Requires exactly one link |
| No double counting | ✅ Guards in 00088 prevent it |
| Legacy BMRs not converted | ✅ All existing BMRs have NULL `booking_money_amount` |

## Safety Confirmation

- ✅ No `approve_import_batch` called
- ✅ No `apply_import_batch` called on business batches
- ✅ No `supabase db push` used
- ✅ Remote database not touched
- ✅ Main DB backed up before migrations
- ✅ Business tables unchanged after migrations