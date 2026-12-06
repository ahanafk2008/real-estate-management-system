# REMS Architecture Audit Report

## Executive Conclusion

**Are Properties and Land Registration correctly separated?** — **Partially.** They are separate tables with distinct purposes, but the linkage is **ambiguous and error-prone**. Land registration references only BMR, not specific properties. A BMR with multiple properties cannot unambiguously register a specific plot.

**Are they incorrectly duplicated?** — **No direct duplication**, but **conceptual overlap** exists in UI and business logic (plot size, ownership, customer).

**Are they correctly linked?** — **No.** The link is BMR→Properties (via bmr_properties) and BMR→Land Registration, but **no direct Property↔Land Registration link exists**. This creates a many-to-many ambiguity when a BMR has multiple plots.

**Missing an important relationship?** — **YES.** A Land Registration should identify the specific Property (or Properties) being registered. Currently it only identifies the BMR.

---

## Current Concept Definitions

### Property
**What it represents:** A **land/plot inventory unit** in a specific Project. Each row = one plot.
- **Identity:** `project_id + plot_number` (unique among live rows)
- **Status lifecycle:** `AVAILABLE → BOOKED → SOLD` (enforced by trigger; `BOOKED` cannot revert to `AVAILABLE`; `SOLD` is terminal)
- **Attributes:** size, size_unit, price, map coordinates, notes
- **Soft-delete:** Allowed only for `AVAILABLE` plots (plots ever referenced by `bmr_properties` are FK-restricted from deletion)
- **Does NOT represent:** A saleable unit with financial terms, a legal parcel with deed, or an ownership record.

### BMR (BMR Account)
**What it represents:** The **financial unit** for a customer's purchase in a project.
- **Identity:** `bmr_number` (immutable sequence starting at 100)
- **Owns:** One shared 50-installment schedule, multiple development charges, multiple registration charges, multiple plot links (`bmr_properties`), one current owner (cached from `ownership_history`)
- **Status:** `ACTIVE | CANCELLED | COMPLETED`
- **Created atomically** with installments + initial ownership + audit
- **Project-scoped:** A customer buying in another project gets a NEW BMR (no cross-project BMR movement)

### BMR Property (bmr_properties)
**Why it exists:** Links a **specific plot** to a **specific BMR** with **per-plot booking money terms**.
- **Business event:** "Customer books plot X under BMR Y with booking money amount Z"
- **One row per plot per BMR** (unique `(bmr_id, property_id)`)
- **Status:** `ACTIVE | COMPLETED | CANCELLED`
- **Partial unique index `uq_active_bp_property`** ensures a plot has at most **one ACTIVE BMR link** at a time
- **Booking money** is tracked per-plot (`booking_money_amount`, `booking_money_received` cache)
- **Project consistency enforced:** Plot's `project_id` must equal BMR's `project_id` (trigger + function)

### Ownership History (ownership_history)
**What event creates a record:** BMR creation (initial owner) or `transfer_ownership()` call.
- **Granularity:** Per **BMR**, NOT per Property. One BMR = one ownership timeline.
- **Current owner:** Exactly one row with `valid_to IS NULL` (enforced by partial unique index `uq_current_owner`)
- **Previous owners:** Never erased; `valid_to` closed when new period opens
- **BMR customer_id cache:** Kept in sync by trigger `trg_sync_bmr_current_owner`
- **Transfer:** Requires `ACTIVE` BMR, new customer, transfer date. Closes old period, opens new one.

### Land Registration (land_registrations)
**What it represents:** A **completed legal deed record** — immutable legal fact.
- **Linked to:** BMR only (`bmr_id` FK). **No direct Property FK.**
- **One deed per row** (`deed_number` unique)
- **Legal facts immutable:** deed_number, bmr_id, registration_date, purchaser_name, seller_name, plot_size, plot_size_unit, registered_by
- **Editable:** Document metadata (storage_key, file_name, size, mime_type) and notes
- **Never deleted** (DELETE forbidden by trigger)
- **No status field** — it is a point-in-time legal record, not a workflow state
- **Plot size/unit:** Free-form entry at creation time; **not validated against actual Property size**

### Registration Charges (registration_charges)
**What it represents:** **Financial charge lines** attached to a BMR (not to a Property or Land Registration).
- **Types:** REGISTRATION_FEE, STAMP_DUTY, LOCAL_GOVERNMENT_TAX, VAT_TAX, MUTATION_NAMJARI, DOCUMENT_DEED, ADJUSTMENT_DISCOUNT, OTHER
- **Paid via:** `payment_allocations` with `allocation_type = 'REG_CHARGE'`
- **Cache:** `paid_amount` maintained by triggers from authoritative allocation ledger
- **Status:** `ACTIVE | CANCELLED` (CANCELLED = voided; only if `paid_amount = 0`)
- **No hardcoded rates** — admin enters actual amounts
- **ADJUSTMENT_DISCOUNT** reduces payable (negative contribution in ledger)

---

## Actual Lifecycle

```
Property Created (AVAILABLE)
    │
    ├─► Available in inventory
    │
    ▼
BMR Created (ACTIVE) ──► 50 Installments generated ──► Initial Ownership (customer)
    │
    ▼
Plot Linked to BMR (link_plot_to_bmr)
    │   • Property status: AVAILABLE → BOOKED
    │   • bmr_properties row: ACTIVE, booking_date, booking_money_amount
    │
    ▼
Booking Money Paid (payment + allocation type BOOKING)
    │   • booking_money_received cache updated
    │
    ▼
Installments Paid (payment + allocation type INSTALLMENT)
    │   • installment.paid_amount cache updated
    │   • One payment may fund multiple installments + multiple plots
    │
    ▼
Development Charges Paid (payment + allocation type DEV_CHARGE)
    │
    ▼
Registration Charges Created (create_registration_charge)
    │   • Multiple charge types per BMR
    │
    ▼
Registration Charges Paid (payment + allocation type REG_CHARGE)
    │
    ▼
Land Registration Started (manual: create land_registrations row)
    │   • Requires: BMR, deed_number, registration_date, purchaser, seller, plot_size, plot_size_unit
    │   • NO validation that plot_size matches any linked Property
    │   • NO validation that purchaser = current owner
    │   • NO validation that registration charges are paid
    │
    ▼
Land Registration Completed (document attached)
    │   • Just adds document_storage_key to existing row
    │
    ▼
Ownership Recorded/Transferred (transfer_ownership)
    │   • Independent of land registration
    │   • Can happen before, after, or without registration
    │
    ▼
Early Settlement (early_settlement) — OPTIONAL
    │   • Pays ALL remaining: booking, installments, dev charges, reg charges
    │   • Sets: bmr_properties=COMPLETED, properties=SOLD, bmr_accounts=COMPLETED
    │
    ▼
BMR Cancelled (cancel_bmr) — ALTERNATIVE PATH
    │   • Only if ACTIVE
    │   • Sets: bmr_accounts=CANCELLED, unpaid installments/dev_charges/reg_charges=CANCELLED,
    │     bmr_properties=CANCELLED
    │   • Property status LEFT AS BOOKED (never auto-reverts to AVAILABLE)
    │   • Paid installments/charges KEPT (not reversed)
```

**Reversibility:**
- Property status: `AVAILABLE → BOOKED` (reversible only via direct admin edit, blocked by trigger for `BOOKED→AVAILABLE`); `SOLD` terminal
- BMR: `ACTIVE → CANCELLED` (irreversible); `ACTIVE → COMPLETED` (via early_settlement, irreversible)
- bmr_properties: `ACTIVE → COMPLETED/CANCELLED` (both terminal, cannot revive)
- Land Registration: Never deleted; legal facts immutable
- Ownership: Periods closed by setting `valid_to`; new period opened — history preserved
- Payments: `ACTIVE → CANCELLED/BOUNCED` (reverses allocations); `CANCELLED/BOUNCED` terminal

**Audit History:** Every state change writes `audit_logs` via `write_audit()` in SECURITY DEFINER functions.

---

## Source of Truth Matrix

| Business Fact | Current Source(s) | Authoritative? | Risk |
|--------------|-------------------|----------------|------|
| **Property availability** | `properties.status` (AVAILABLE/BOOKED/SOLD) + `uq_active_bp_property` index on `bmr_properties` | **Conflict** | **CRITICAL** — Property can be `BOOKED` but have no ACTIVE bmr_properties link (after BMR cancel). Or have ACTIVE link but property status not updated. |
| **Current property-BMR link** | `bmr_properties` WHERE `status='ACTIVE'` (partial unique index) | **Yes** (index-enforced) | **LOW** — Well constrained |
| **Current customer/owner** | `bmr_accounts.customer_id` (cache) vs `ownership_history` WHERE `valid_to IS NULL` | **Conflict** | **HIGH** — Cache verified by trigger but drift possible during transfer (transient null window) |
| **Registration status** | **No single source** — `land_registrations` exists (yes/no) but no status field | **Missing** | **HIGH** — Cannot query "registered vs not registered" per property |
| **Registration date** | `land_registrations.registration_date` (if row exists) | **Yes** (if row exists) | **MEDIUM** — But which property? Ambiguous for multi-plot BMR |
| **Registration charges owed** | `registration_charges` (amount, paid_amount cache) + `v_bmr_ledger` view | **Yes** (ledger view authoritative) | **LOW** — Cache verified by trigger |
| **Deed/document state** | `land_registrations.document_storage_key` (NULL = no file) | **Yes** | **LOW** |
| **Plot size for registration** | `land_registrations.plot_size/unit` (free entry) vs `properties.size/unit` | **Conflict** | **CRITICAL** — No validation; can register wrong size |
| **Which property registered** | **None** — inferred via `bmr_properties` join in UI only | **Missing** | **CRITICAL** — Multi-plot BMR: ambiguous |

---

## Property ↔ Registration Relationship

**Current implementation:**
```
land_registrations.bmr_id → bmr_accounts.id
bmr_properties.bmr_id → bmr_accounts.id
bmr_properties.property_id → properties.id
```

**How they connect:** Only through **BMR**. Land registration knows the BMR; UI joins to find linked properties.

**Problems:**
1. **No direct FK** from `land_registrations` to `properties` or `bmr_properties`
2. **Multi-plot BMR:** If BMR has 3 plots, a land registration for that BMR — which plot(s)? UI shows all linked properties, but DB doesn't know.
3. **Wrong property risk:** Can create land registration for BMR, enter any plot_size/unit, and it will "attach" to all linked properties in UI
4. **Cross-BMR risk:** Prevented by FK (land_registration.bmr_id must exist), but if BMR has property from another project (impossible due to project consistency), still no plot-level control
5. **Cancelled BMR's property:** Land registration can be created for a CANCELLED BMR (no check in repository/service). The BMR status is not validated.
6. **Property already registered:** No constraint prevents multiple land_registrations for same BMR (different deed_numbers). Could register same BMR twice.
7. **Conflicting ownership:** Land registration `purchaser_name` is free text; not validated against `ownership_history` current owner.

---

## Findings

| Severity | Finding | Evidence | Production Risk |
|----------|---------|----------|-----------------|
| **CRITICAL** | Land registration does not identify which Property is being registered | `land_registrations` has `bmr_id` FK only; no `property_id` or `bmr_property_id` | Deed could reference wrong plot; multi-plot BMRs ambiguous; legal liability |
| **CRITICAL** | Plot size in land registration not validated against actual Property size | `land_registrations.plot_size/unit` free entry; no CHECK against `properties.size/unit` | Deed records incorrect area; legal disputes; tax miscalculation |
| **CRITICAL** | Property status can be BOOKED with no ACTIVE BMR link (after cancel_bmr) | `cancel_bmr` sets `bmr_properties=CANCELLED` but leaves `properties.status=BOOKED` (test 6 in bmr_cancel_test.sql) | Property appears booked but no BMR owns it; cannot be relinked (trigger blocks BOOKED→AVAILABLE) |
| **HIGH** | No validation that land registration purchaser = current BMR owner | `createLandRegistration` accepts any `purchaser_name` string; no cross-check with `ownership_history` | Deed records wrong buyer; ownership mismatch |
| **HIGH** | No validation that registration charges are paid before land registration | `land_registrations` insert has no check on `registration_charges.paid_amount` | Can register deed while registration fees unpaid |
| **HIGH** | Ownership (per BMR) and Land Registration (per BMR) are disconnected | `transfer_ownership` and `create_land_registration` independent; no shared workflow | Ownership can transfer without registration; registration can happen without ownership change |
| **HIGH** | Property status BOOKED→AVAILABLE transition blocked by trigger, but cancel_bmr leaves it BOOKED | `properties_guard` trigger rejects `BOOKED→AVAILABLE`; `cancel_bmr` explicitly doesn't touch property status (migration 00011 comment) | Stranded BOOKED properties after cancellation; manual admin fix required |
| **MEDIUM** | Multiple land_registrations per BMR allowed (different deed_numbers) | `land_registrations` unique on `deed_number` only; no unique on `bmr_id` | Can accidentally register same BMR twice; no "already registered" guard |
| **MEDIUM** | Land registration can be created for CANCELLED/COMPLETED BMR | Repository/service does not check `bmr_accounts.status` | Registering deed for cancelled deal |
| **MEDIUM** | `bmr_accounts.customer_id` cache vs `ownership_history` drift window | During transfer: old period closed, new not yet opened → cache stale until trigger fires | Transient inconsistency; UI may show wrong owner briefly |
| **MEDIUM** | Registration charges are per-BMR, not per-Property | `registration_charges.bmr_id` FK; charge types like STAMP_DUTY are typically per-deed/plot | If BMR has 3 plots, one STAMP_DUTY charge for all? Or three? Ambiguous |
| **LOW** | Land registration document bucket is private but no RLS on document access | Storage bucket configured private; but document access via API only checks admin | Low — API enforces auth |
| **INFORMATIONAL** | Property price never used in financial calculations | `properties.price` stored but ledger uses installment_amount × count + booking + dev charges + reg charges | Price is informational only; not source of truth for financials |
| **INFORMATIONAL** | Land registration has `owner_id` (profile) for per-user isolation (migration 00020) | `land_registrations.owner_id` added for RLS per-user isolation | Multi-tenancy support; not a functional issue |

---

## Scenario Results

### Scenario A: Available plot → customer buys → payments → registration → ownership
**Supported cleanly?** **Mostly yes, with gaps.**
- ✅ Plot created AVAILABLE
- ✅ BMR created with customer, installments, ownership
- ✅ Plot linked → BOOKED, booking money recorded
- ✅ Payments allocated to booking, installments, dev charges, reg charges
- ⚠️ Land registration: Manual entry of plot_size/unit (no validation), purchaser_name free text (no owner check), reg charges payment not verified
- ⚠️ Ownership: Already set at BMR creation; `transfer_ownership` optional but not tied to registration
- ⚠️ If early_settlement used: marks COMPLETED/SOLD automatically
- **Gap:** No enforceable link between registration and ownership change

### Scenario B: Customer books plot → BMR cancelled before registration
**Supported cleanly?** **Partially — leaves stranded state.**
- ✅ BMR cancelled: status=CANCELLED, unpaid obligations voided, bmr_properties=CANCELLED
- ❌ Property status remains BOOKED (test 6 in bmr_cancel_test.sql confirms this is deliberate)
- ❌ Trigger blocks `BOOKED→AVAILABLE` — property cannot be relisted without manual DB edit
- ❌ Plot cannot be linked to new BMR (uq_active_bp_property allows it since old link is CANCELLED, but property status BOOKED blocks link_plot_to_bmr which requires AVAILABLE)
- **Result:** Plot stuck in BOOKED limbo. Requires client decision (REQ 11 notes this).

### Scenario C: Customer has two plots under one BMR
**Supported cleanly?** **Yes for financials, NO for registration.**
- ✅ Two `bmr_properties` rows, same BMR, shared installments, separate booking money
- ✅ One payment can fund both plots' booking money (test 8 in integrity_test.sql)
- ✅ Ledger aggregates correctly (`v_bmr_ledger`)
- ❌ **Land registration:** Single registration for BMR — which plot? UI shows both. Deed has single plot_size. No way to register only one plot.
- ❌ **Registration charges:** Per-BMR, not per-plot. STAMP_DUTY for two plots? One charge or two? Ambiguous.

### Scenario D: Customer registers one plot but not the other
**Supported cleanly?** **NO.**
- Land registration is per-BMR, not per-Property.
- Cannot create land registration for only one of multiple plots in a BMR.
- Would need separate BMRs per plot (but installments are shared per BMR — REQ 1).
- **Architecture conflict:** Shared installment schedule (per BMR) vs per-plot registration (legal requirement).

### Scenario E: Ownership transferred after registration
**Supported cleanly?** **Yes, but disconnected.**
- ✅ `transfer_ownership()` works independently
- ✅ Ownership history preserved
- ❌ Land registration still shows original `purchaser_name`/`seller_name` (immutable)
- ❌ No link between transfer and registration — two separate records with potentially conflicting info

### Scenario F: Registration started but never completed
**Supported cleanly?** **Yes — but "started" = "completed" in current model.**
- Land registration row created = deed recorded. No intermediate "started" state.
- Document attachment is optional (can update later).
- No workflow state (pending/completed/rejected) — just a legal fact record.
- **Gap:** No way to track "registration in progress" vs "deed executed".

### Scenario G: Registration completed but payment balance outstanding
**Supported cleanly?** **YES — no prevention.**
- Land registration creation does not check `registration_charges.paid_amount` or ledger `remaining`.
- Early settlement requires full payment, but manual land registration does not.
- **Business rule not established by current implementation.** (Per instructions: explicitly reported.)

---

## Unknown Business Rules (Require Client Clarification)

1. **Should a Property be able to return to AVAILABLE after BMR cancellation?**
   - Current: Trigger blocks `BOOKED→AVAILABLE`; `cancel_bmr` leaves property BOOKED.
   - Migration 00011 comment: "REQ 11: exact post-cancellation status REQUIRES CLIENT CONFIRMATION"

2. **Can one BMR legally register multiple plots in a single deed?**
   - Current: Land registration has single `plot_size` — implies one plot per deed.
   - But BMR can have multiple plots. How to register them?

3. **Are registration charges per-deed (per plot) or per-BMR?**
   - Current: Per-BMR. But STAMP_DUTY, MUTATION_NAMJARI are typically per plot/deed.

4. **Should land registration require full payment of registration charges?**
   - Current: No enforcement. Business rule not established.

5. **Should land registration automatically update ownership?**
   - Current: No. `purchaser_name` free text, not linked to customer.

6. **Can a plot be registered under a different BMR than its current link?**
   - Current: Land registration only references BMR. If BMR cancelled, can still register? (No check)

7. **What happens if land registration plot_size ≠ property.size?**
   - Current: No validation. Which is authoritative for legal/tax purposes?

8. **Is "early_settlement" the only path to COMPLETED/SOLD, or can registration alone complete?**
   - Current: Only `early_settlement` sets COMPLETED/SOLD. Land registration does not change statuses.

---

## Recommended Changes

### 1. No Change Required
- Core financial integrity (payments, allocations, installments, ledger) — solid
- BMR creation atomicity — correct
- Ownership history per BMR — correct for financial ownership
- Audit trail — comprehensive

### 2. Documentation/UI Clarification
- Document that Property price is informational only
- Clarify in UI that Land Registration "Property" section shows all BMR-linked plots (not deed-specific)
- Document that registration charges are per-BMR (admin must create per-plot charges if needed)
- Note that BMR cancellation leaves properties BOOKED — manual intervention needed

### 3. Code Changes (Application Logic)
- **Add BMR status check** in `createLandRegistration` service: reject if BMR not ACTIVE/COMPLETED
- **Add purchaser validation** in land registration create: verify `purchaser_name` matches current owner (or at least warn)
- **Add registration charges paid check** (optional, per business rule decision): warn or block if unpaid
- **Fix multi-plot registration UI:** Allow selecting specific plot(s) from BMR's linked properties

### 4. Database/Schema Changes
| Change | Rationale |
|--------|-----------|
| Add `bmr_property_id` FK to `land_registrations` (nullable, or array for multi-plot) | Identify exactly which plot(s) the deed covers |
| Add CHECK or trigger to validate `land_registrations.plot_size/unit` against linked `bmr_properties → properties` | Prevent incorrect deed area |
| Add `status` to `land_registrations` (PENDING/COMPLETED/REJECTED) or separate `registration_workflow` table | Track registration process, not just final deed |
| Add unique constraint: one `land_registration` per `bmr_property_id` (or per property per BMR) | Prevent duplicate registration of same plot |
| Modify `cancel_bmr` to set property status based on client decision (AVAILABLE or keep BOOKED) | Resolve stranded BOOKED properties |
| Add `property_id` to `registration_charges` (nullable) | Allow per-plot charges (STAMP_DUTY per deed) |

### 5. Client Business Decision Required
1. **Post-cancellation property status:** AVAILABLE vs BOOKED (currently BOOKED, trigger blocks revert)
2. **Registration charge granularity:** Per-BMR vs per-Plot (currently per-BMR)
3. **Land registration workflow:** Single deed per plot? Per BMR? Multi-plot deed?
4. **Registration payment prerequisite:** Must registration charges be paid before deed recording?
5. **Ownership ↔ Registration link:** Should registration trigger ownership transfer? Or vice versa?

---

## Final Verdict

**NOT READY — BUSINESS/ARCHITECTURE ISSUE FOUND**

### Why:

1. **CRITICAL: Land Registration ↔ Property link missing** — The most fundamental gap. A deed must identify the specific land parcel. Current design only links to BMR, making multi-plot BMRs legally ambiguous.

2. **CRITICAL: Plot size not validated** — Deed records free-form plot size with no check against actual property dimensions.

3. **CRITICAL: Stranded BOOKED properties after cancellation** — Properties become unrelinkable without manual DB intervention. Trigger blocks the only programmatic path back to AVAILABLE.

4. **HIGH: Registration charges per-BMR vs per-Plot ambiguity** — Financial and legal mismatch for multi-plot BMRs.

5. **HIGH: Ownership and Registration disconnected** — Two independent tracks for what should be a coordinated legal/financial event.

### What would make it SAFE FOR PRODUCTION:
- Add `bmr_property_id` to `land_registrations` (or junction table for multi-plot deeds)
- Validate plot_size against Property at registration creation
- Resolve post-cancellation property status (schema or trigger change)
- Decide and implement registration charge granularity
- Add business rule enforcement (registration charges paid? ownership match?)

**Without these fixes, the system can produce legally ambiguous deeds, stranded inventory, and financial/legal discrepancies in multi-plot scenarios.**