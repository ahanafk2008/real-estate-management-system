# Dependency Matrix for Removal Operations

This document maps all entity relationships and classifies each dependency for removal operations.

## Dependency Classification

| Type | Description | Behavior |
|------|-------------|----------|
| **BLOCKING** | Entity cannot be removed while this record exists in active state | Removal rejected; user must resolve first |
| **CASCADE-REMOVE** | Dependent record can be safely soft-deleted together with parent | Removed/archived in same transaction |
| **PRESERVE** | Parent can be removed while historical record remains | Historical record stays intact |
| **REQUIRES-CONFIRMATION** | Dependent record is affected but requires explicit confirmation | Shown in confirmation dialog; user must approve |

---

## CUSTOMER

| Dependent Entity | Relationship | Current State | Classification | Notes |
|------------------|--------------|---------------|----------------|-------|
| **nominees** | `nominees.customer_id` → `customers.id` (FK RESTRICT) | Active (deleted_at IS NULL) | **CASCADE-REMOVE** | Soft-deleted with customer; only one current nominee allowed |
| | | Historical (deleted_at IS NOT NULL) | **PRESERVE** | Historical nominees remain |
| **bmr_accounts** | `bmr_accounts.customer_id` → `customers.id` (FK RESTRICT) | ACTIVE | **BLOCKING** | Customer with active BMR cannot be removed |
| | | CANCELLED | **PRESERVE** | Cancelled BMRs are financial history |
| **ownership_history** | `ownership_history.owner_customer_id` → `customers.id` (FK RESTRICT) | Any period, incl. current (valid_to IS NULL) | **PRESERVE** | Ownership periods are immutable financial/legal history and are never deleted. An open (current) period mirrors `bmr_accounts.customer_id` (cache synced by 00011 triggers), so for ACTIVE BMRs it is the same fact as the active-BMR blocker, and for CANCELLED/COMPLETED BMRs it is retained history. It is therefore NOT a removal blocker (00040); the Ownership Transfer workflow (its only former resolution path) is retired — Land Registration is the registration/ownership workflow. |
| | | Historical (valid_to IS NOT NULL) | **PRESERVE** | Previous ownership is financial history |
| **customer_documents** | `customer_documents.customer_id` → `customers.id` (FK RESTRICT) | Current (is_current = true) | **CASCADE-REMOVE** | Soft-deleted with customer |
| | | Historical (is_current = false) | **PRESERVE** | Version history preserved |
| **payments** | Through BMR → `payments.bmr_id` | Any | **PRESERVE** | Financial history never deleted |
| **refunds** | Through BMR → `refunds.bmr_id` | Any | **PRESERVE** | Financial history never deleted |
| **audit_logs** | `audit_logs.entity_id` = `customers.id` | Any | **PRESERVE** | Immutable audit trail |

---

## PROJECT

| Dependent Entity | Relationship | Current State | Classification | Notes |
|------------------|--------------|---------------|----------------|-------|
| **properties** | `properties.project_id` → `projects.id` (FK RESTRICT) | AVAILABLE | **CASCADE-REMOVE** | Soft-deleted with project |
| | | BOOKED/SOLD | **BLOCKING** | Has BMR links; cannot orphan |
| **bmr_accounts** | `bmr_accounts.project_id` → `projects.id` (FK RESTRICT) | ACTIVE | **BLOCKING** | Project with active BMR cannot be removed |
| | | CANCELLED | **PRESERVE** | Cancelled BMRs are financial history |
| **bmr_properties** | Through BMR | ACTIVE | **BLOCKING** (via BMR) | Plot linked to active BMR |
| | | CANCELLED/COMPLETED | **PRESERVE** | Historical links |
| **installments** | Through BMR | Any | **PRESERVE** | Financial history |
| **development_charges** | Through BMR | Any | **PRESERVE** | Financial history |
| **payments** | Through BMR | Any | **PRESERVE** | Financial history never deleted |
| **refunds** | Through BMR | Any | **PRESERVE** | Financial history never deleted |
| **ownership_history** | Through BMR | Any | **PRESERVE** | Financial history |
| **land_registrations** | Through BMR → `land_registrations.bmr_id` | Any | **PRESERVE** | Legal history; delete forbidden by trigger |

---

## BMR (Cancelled, Not Removed)

The BMR uses `cancel_bmr` function which:
- Sets status = 'CANCELLED', cancelled_at, cancelled_by
- Cancels unpaid installments (status → 'CANCELLED')
- Cancels unpaid development_charges (status → 'CANCELLED')
- Cancels active bmr_properties (status → 'CANCELLED')
- **Properties.status is deliberately LEFT UNTOUCHED** (REQ 11)

| Dependent Entity | Relationship | On Cancel | Classification | Notes |
|------------------|--------------|-----------|----------------|-------|
| **installments** | `installments.bmr_id` → `bmr_accounts.id` | Unpaid → CANCELLED | **CASCADE-REMOVE** (status change) | Paid installments preserved |
| **development_charges** | `development_charges.bmr_id` → `bmr_accounts.id` | Unpaid → CANCELLED | **CASCADE-REMOVE** (status change) | Paid charges preserved |
| **bmr_properties** | `bmr_properties.bmr_id` → `bmr_accounts.id` | ACTIVE → CANCELLED | **CASCADE-REMOVE** (status change) | COMPLETED preserved |
| **properties** | Through bmr_properties | **UNCHANGED** | **PRESERVE** | Status not modified per REQ 11 |
| **payments** | `payments.bmr_id` → `bmr_accounts.id` | Unchanged | **PRESERVE** | Financial history |
| **refunds** | `refunds.bmr_id` → `bmr_accounts.id` | Unchanged | **PRESERVE** | Financial history |
| **ownership_history** | `ownership_history.bmr_id` → `bmr_accounts.id` | Unchanged | **PRESERVE** | Financial history |

---

## PROPERTY (Soft-delete/Archive)

Only AVAILABLE properties with no BMR history can be archived.

| Dependent Entity | Relationship | Current State | Classification | Notes |
|------------------|--------------|---------------|----------------|-------|
| **bmr_properties** | `bmr_properties.property_id` → `properties.id` (FK RESTRICT) | ACTIVE | **BLOCKING** | Plot linked to active BMR |
| | | CANCELLED | **PRESERVE** | Historical link |
| | | COMPLETED | **PRESERVE** | Historical link |
| **ownership_history** | Through BMR | Any | **PRESERVE** | Financial history |
| **land_registrations** | Through BMR | Any | **PRESERVE** | Legal history |

---

## CUSTOMER DOCUMENTS

| Dependent Entity | Relationship | Classification | Notes |
|------------------|--------------|----------------|-------|
| **customer_documents** | Independent (versioned) | **CASCADE-REMOVE** | Soft-deleted; version history in Storage preserved |

---

## BMR DOCUMENTS

| Dependent Entity | Relationship | Classification | Notes |
|------------------|--------------|----------------|-------|
| **bmr_documents** | `bmr_documents.bmr_id` → `bmr_accounts.id` (FK RESTRICT) | **CASCADE-REMOVE** | Soft-deleted; version history in Storage preserved |
| **ownership_history** | `bmr_documents.ownership_history_id` | **PRESERVE** | If linked to ownership period |

---

## LAND REGISTRATIONS

| Classification | Notes |
|----------------|-------|
| **NEVER REMOVED** | Legal history; `trg_land_registrations_no_delete` forbids DELETE; no archive mechanism exists |

---

## FINANCIAL ENTITIES (Never Removed)

| Entity | Removal Policy |
|--------|----------------|
| payments | Never deleted; CANCELLED/BOUNCED are final states |
| payment_allocations | Never deleted; REVERSED via cancellation/refund |
| refunds | Never deleted; CANCELLED is final state |
| refund_allocations | Never deleted; REVERSED via refund cancellation |
| installments | Never deleted; CANCELLED for unpaid only |
| development_charges | Never deleted; CANCELLED for unpaid only |
| ownership_history | Never deleted; immutable periods |
| audit_logs | Immutable; purge only via admin job |

---

## Summary: Entities with Remove/Archive Operations

| Entity | Current Operation | Archive/Delete Type |
|--------|-------------------|---------------------|
| customers | `archiveCustomer` | Soft-delete (status=ARCHIVED, deleted_at, deleted_by) + deleted_records |
| projects | `archiveProject` | Soft-delete (status=ARCHIVED, deleted_at, deleted_by) + deleted_records |
| properties | `archiveProperty` | Soft-delete (deleted_at, deleted_by) + deleted_records (AVAILABLE only) |
| customer_documents | `archiveCustomerDocument` | Soft-delete (deleted_at, deleted_by) + deleted_records |
| bmr_documents | `archiveBmrDocument` | Soft-delete (deleted_at, deleted_by) + deleted_records |
| bmr_accounts | `cancel_bmr` | Status change to CANCELLED (not archive) |

---

## Business Rules Requiring Client Decision

| Entity | Relationship | Question |
|--------|--------------|----------|
| **Customer** | `ownership_history` (current) | RESOLVED 2026-09: an open ownership period NO LONGER blocks customer removal. It is the same customer→BMR relationship as `bmr_accounts.customer_id` (trigger-synced cache); for CANCELLED/COMPLETED BMRs it is retained history. The Ownership Transfer workflow is retired (per client); Land Registration is the registration workflow. See migration 00040. |
| **Project** | `properties` (BOOKED/SOLD) | Should a project with booked/sold properties be removable if all BMRs are cancelled first? Currently BLOCKING. |
| **Project** | `land_registrations` | Legal history preserved - confirmed PRESERVE. |
| **Property** | `bmr_properties` (CANCELLED) | Should a property with cancelled BMR history be archivable? Currently PRESERVE (has BMR history = blocked). |

---

## Implementation Notes

1. **Central Dependency Service**: Create `checkRemovalDependencies(entityType, entityId)` server-side function
2. **Re-check on Mutation**: Server must re-verify dependencies immediately before executing removal
3. **Atomic Operations**: Use database transactions where multiple records are modified
4. **Audit Trail**: Every removal must write to `audit_logs` and `deleted_records`
5. **Restore**: Existing `restoreDeletedRecord` mechanism works for soft-deleted entities
6. **Financial Safety**: NEVER hard-delete financial tables; use status changes only