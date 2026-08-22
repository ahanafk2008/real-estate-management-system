# Database ERD — Real Estate Management System

> **Status: DESIGN ONLY (Stage 2 Revision).** No migrations exist. This diagram
> describes the intended schema in `docs/DATABASE_ARCHITECTURE.md`. Mermaid
> syntax renders in GitHub, VS Code, and most Markdown viewers. Full field
> lists live in `docs/DATABASE_ARCHITECTURE.md`; the ERD shows key attributes
> and, importantly, all relationships and cardinalities.
>
> Revision changes: `BOOKINGS` became **`BMR_PROPERTIES`** (pure BMR↔plot link,
> no installment schedule); `INSTALLMENTS` moved under **`BMR_ACCOUNTS`** (one
> shared 50-schedule per BMR); **`REFUNDS`** and **`REFUND_ALLOCATIONS`** were
> added (REQ 12).
>
> Final Stage 2 confirmation: `BMR_ACCOUNTS.bmr_number` is an **auto-generated
> serial `integer`** (from `bmr_number_seq`, starts at 100, unbounded, never
> reused), not an admin-entered text value.

Legend:

- `||` : exactly one
- `o{` : zero or many
- `|{` : one or many
- `o|` : zero or one
- The dashed self-relationships on `PAYMENT_ALLOCATIONS` and
  `REFUND_ALLOCATIONS` are the reversal pair and the refund-reversal pointer.

```mermaid
erDiagram
    PROFILES {
        uuid id PK "= auth.users.id"
        text full_name
        enum role "ADMIN | STAFF"
        boolean is_active
    }

    CUSTOMERS {
        uuid id PK
        text full_name
        text father_name
        text mother_name
        date date_of_birth
        text phone
        text alternate_phone
        text email
        text nid "partial unique"
        text address
        text profession
        enum status "ACTIVE | ARCHIVED"
        timestamptz deleted_at
    }

    NOMINEES {
        uuid id PK
        uuid customer_id FK "0 or 1 per customer (optional)"
        text full_name
        text relation
        text nid
        date date_of_birth
        text phone
        text address
    }

    PROJECTS {
        uuid id PK
        text name
        text location
        text status "ACTIVE | ARCHIVED"
    }

    PROPERTIES {
        uuid id PK
        uuid project_id FK "> properties per project"
        text plot_number "unique per project"
        numeric size
        text size_unit
        numeric price
        enum status "AVAILABLE | BOOKED | SOLD"
        int map_row
        int map_col
        jsonb map_polygon
    }

    BMR_ACCOUNTS {
        uuid id PK
        integer bmr_number "auto-serial (seq, starts 100), unique, NOT PK"
        uuid project_id FK "BMR stays in one project"
        uuid customer_id FK "current owner (cache)"
        int installment_count "= 50, shared per BMR"
        numeric installment_amount "fixed per BMR"
        enum status "ACTIVE | CANCELLED"
        timestamptz generated_at
        timestamptz cancelled_at
    }

    BMR_PROPERTIES {
        uuid id PK
        uuid bmr_id FK
        uuid property_id FK "one active link per plot"
        enum status "ACTIVE | COMPLETED | CANCELLED"
        date booking_date
        numeric booking_money_amount "per-plot deposit"
        numeric booking_money_received "cache"
    }

    INSTALLMENTS {
        uuid id PK
        uuid bmr_id FK "shared 50-schedule per BMR"
        int installment_no "1..50, unique per BMR"
        numeric amount
        enum status "ACTIVE | CANCELLED"
        numeric paid_amount "cache, 0 or full amount"
    }

    DEVELOPMENT_CHARGES {
        uuid id PK
        uuid bmr_id FK
        uuid bmr_property_id FK "optional plot attribution"
        text label
        numeric amount_due
        enum status "ACTIVE | CANCELLED"
        numeric paid_amount "cache"
    }

    PAYMENTS {
        uuid id PK
        uuid bmr_id FK
        text receipt_number
        numeric amount
        date payment_date
        enum method "CASH | CHEQUE | MOBILE_BANKING | BANK"
        text cheque_number "CHEQUE"
        date cheque_date
        text bank_name "CHEQUE"
        text mobile_banking_provider "MOBILE_BANKING"
        text transaction_reference "MOBILE_BANKING"
        enum status "ACTIVE | CANCELLED | BOUNCED"
        uuid recorded_by FK "> PROFILES"
    }

    PAYMENT_ALLOCATIONS {
        uuid id PK
        uuid payment_id FK
        uuid bmr_id FK
        uuid bmr_property_id FK "optional plot tag (one payment > many plots)"
        enum allocation_type "BOOKING | INSTALLMENT | DEV_CHARGE"
        uuid installment_id FK "when type INSTALLMENT"
        uuid development_charge_id FK "when type DEV_CHARGE"
        numeric amount
        enum status "ACTIVE | REVERSED"
        uuid reversed_by_allocation_id FK "self : reversal pair"
        uuid reversed_by_refund_allocation_id FK "> REFUND_ALLOCATIONS"
        uuid created_by FK "> PROFILES"
    }

    REFUNDS {
        uuid id PK
        uuid bmr_id FK
        uuid payment_id FK "original payment being refunded"
        numeric amount
        date refund_date
        enum method "CASH | CHEQUE | MOBILE_BANKING | BANK"
        text cheque_number
        text bank_name
        text mobile_banking_provider
        text transaction_reference
        text reason
        enum status "ACTIVE | CANCELLED"
        uuid approved_by FK "> PROFILES"
        uuid recorded_by FK "> PROFILES"
    }

    REFUND_ALLOCATIONS {
        uuid id PK
        uuid refund_id FK
        uuid payment_allocation_id FK "allocation being reversed"
        numeric amount
        enum status "ACTIVE | REVERSED"
    }

    OWNERSHIP_HISTORY {
        uuid id PK
        uuid bmr_id FK
        uuid owner_customer_id FK "> CUSTOMERS"
        timestamptz valid_from
        timestamptz valid_to "NULL = current owner"
        text reason "initial | transfer | succession"
        uuid performed_by FK "> PROFILES"
    }

    CUSTOMER_DOCUMENTS {
        uuid id PK
        uuid customer_id FK
        enum document_type "NID_FRONT | NID_BACK | PHOTO | NOMINEE | SUCCESSOR_CERTIFICATE | OTHER"
        text storage_key
        text mime_type "jpg | png | pdf"
        int file_size_bytes "<= 5MB"
        int version
        boolean is_current
    }

    BMR_DOCUMENTS {
        uuid id PK
        uuid bmr_id FK
        uuid ownership_history_id FK "transfer documents"
        enum document_type "BOOKING_FORM | TRANSFER | RECEIPT | REFUND_RECEIPT | SUCCESSOR_CERTIFICATE | OTHER"
        text storage_key
        text mime_type
        int file_size_bytes "<= 5MB"
        int version
        boolean is_current
    }

    AUDIT_LOGS {
        uuid id PK
        uuid actor_id FK "> PROFILES"
        text action
        text entity_type
        uuid entity_id
        text summary
        jsonb old_values
        jsonb new_values
        timestamptz created_at
    }

    DELETED_RECORDS {
        uuid id PK
        text entity_type
        uuid entity_id
        jsonb restore_payload
        timestamptz deleted_at
        timestamptz purge_after "deleted_at + 90 days"
        timestamptz purged_at
    }

    %% ---------------------------------------------------------------
    %% Relationships
    %% ---------------------------------------------------------------
    PROFILES ||--o{ AUDIT_LOGS : "performs"
    PROFILES ||--o{ PAYMENTS : "records"
    PROFILES ||--o{ REFUNDS : "approves / records"
    PROFILES ||--o{ OWNERSHIP_HISTORY : "processes"

    CUSTOMERS o|--o| NOMINEES : "has (optional)"
    CUSTOMERS ||--o{ BMR_ACCOUNTS : "owns (current)"
    CUSTOMERS ||--o{ OWNERSHIP_HISTORY : "appears as owner"
    CUSTOMERS ||--o{ CUSTOMER_DOCUMENTS : "has"

    PROJECTS ||--o{ PROPERTIES : "contains"
    PROJECTS ||--o{ BMR_ACCOUNTS : "contains"

    PROPERTIES ||--o{ BMR_PROPERTIES : "linked by"
    BMR_ACCOUNTS ||--o{ BMR_PROPERTIES : "holds plots"
    BMR_ACCOUNTS ||--o{ INSTALLMENTS : "has shared 50"
    BMR_ACCOUNTS ||--o{ DEVELOPMENT_CHARGES : "may have many"
    BMR_ACCOUNTS ||--o{ PAYMENTS : "receives"
    BMR_ACCOUNTS ||--o{ REFUNDS : "returns money"
    BMR_ACCOUNTS ||--o{ OWNERSHIP_HISTORY : "has owner periods"
    BMR_ACCOUNTS ||--o{ BMR_DOCUMENTS : "has"

    BMR_PROPERTIES o|--o{ DEVELOPMENT_CHARGES : "optional plot charge"
    BMR_PROPERTIES o|--o{ PAYMENT_ALLOCATIONS : "optional plot tag"

    INSTALLMENTS ||--o{ PAYMENT_ALLOCATIONS : "settled by"
    DEVELOPMENT_CHARGES ||--o{ PAYMENT_ALLOCATIONS : "settled by"

    PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : "applied to"
    PAYMENTS ||--o{ REFUNDS : "refunded by"
    REFUNDS ||--o{ REFUND_ALLOCATIONS : "reverses lines of"
    PAYMENT_ALLOCATIONS o|--o{ REFUND_ALLOCATIONS : "reversed by refund"
    PAYMENT_ALLOCATIONS o|--o{ PAYMENT_ALLOCATIONS : "reverses (self)"
```

## Reading the diagram

1. **`CUSTOMERS ── owns ── BMR_ACCOUNTS`** — a customer may own zero or many
   BMRs (current owners). Past ownership is preserved independently in
   `OWNERSHIP_HISTORY`, which also references `CUSTOMERS`, so a previous owner
   remains a customer row and their ownership rows are never erased.
   `NOMINEES` is **optional** (zero or one per customer; none required for
   historical owners).

2. **`BMR_ACCOUNTS ── has shared 50 ── INSTALLMENTS`** — the **key revision**.
   The 50-installment schedule belongs to the **BMR**, not to a plot/booking
   (REQ 1). `BMR_ACCOUNTS ── holds ── BMR_PROPERTIES` links plots to the BMR;
   there is no per-plot schedule. A BMR with Plot 101 and Plot 102 has **one**
   `INSTALLMENTS` set of 50 rows.

3. **`BMR_ACCOUNTS ── may have many ── DEVELOPMENT_CHARGES`** — multiple
   charges per BMR, each optionally attributed to a plot via
   `bmr_property_id` (REQ 3). They never merge into installments.

4. **`PAYMENTS ── applied to ── PAYMENT_ALLOCATIONS`** with optional
   `bmr_property_id` — the admin decides allocation (REQ 2). A single payment
   covers many targets and **many plots of the same BMR** (REQ 9). Target types
   are `BOOKING` (booking money of a plot), `INSTALLMENT` (shared schedule),
   and `DEV_CHARGE`.

5. **`PAYMENTS ── refunded by ── REFUNDS ── reverses ── REFUND_ALLOCATIONS ──
   targets ── PAYMENT_ALLOCATIONS`** — refunds are proper financial reversals
   (REQ 12): the original payment stays; `REFUND_ALLOCATIONS` mark specific
   `PAYMENT_ALLOCATIONS` as reversed, so original + refund are fully
   reconstructable.

6. **`PAYMENT_ALLOCATIONS` self-relationship** — the generic reversal pair
   (payment cancel, cheque bounce, payment edit).

7. **`PROPERTIES ── linked by ── BMR_PROPERTIES`** 1:N over time, but at most
   one ACTIVE link per property (partial unique index), and plots stay separate
   rows even when the same BMR holds several.

8. **`BMR_ACCOUNTS.bmr_number` is an auto-generated serial integer** supplied by
   `bmr_number_seq` (starts at 100, unbounded, never reused). It is `UNIQUE` but
   never the PK; the application searches BMRs by this column (REQ 4 final).

## Cardinality table (quick reference)

| From | To | Through | Cardinality |
|------|----|---------|-------------|
| `customers` | `bmr_accounts` | `customer_id` (current owner) | 1 : N |
| `customers` | `nominees` | `customer_id` | 1 : 0..1 (optional) |
| `customers` | `ownership_history` | `owner_customer_id` | 1 : N |
| `customers` | `customer_documents` | `customer_id` | 1 : N |
| `projects` | `properties` | `project_id` | 1 : N |
| `projects` | `bmr_accounts` | `project_id` | 1 : N |
| `properties` | `bmr_properties` | `property_id` | 1 : N (≤1 ACTIVE) |
| `bmr_accounts` | `bmr_properties` | `bmr_id` | 1 : N |
| `bmr_accounts` | `installments` | `bmr_id` | **1 : 50 (shared)** |
| `bmr_accounts` | `development_charges` | `bmr_id` | 1 : N |
| `bmr_accounts` | `payments` | `bmr_id` | 1 : N |
| `bmr_accounts` | `refunds` | `bmr_id` | 1 : N |
| `bmr_accounts` | `ownership_history` | `bmr_id` | 1 : N (≤1 current) |
| `bmr_accounts` | `bmr_documents` | `bmr_id` | 1 : N |
| `bmr_properties` | `development_charges` | `bmr_property_id` | 1 : N (optional) |
| `bmr_properties` | `payment_allocations` | `bmr_property_id` | 1 : N (optional tag) |
| `installments` | `payment_allocations` | `installment_id` | 1 : N |
| `development_charges` | `payment_allocations` | `development_charge_id` | 1 : N |
| `payments` | `payment_allocations` | `payment_id` | 1 : N |
| `payments` | `refunds` | `payment_id` | 1 : N |
| `refunds` | `refund_allocations` | `refund_id` | 1 : N |
| `payment_allocations` | `refund_allocations` | `payment_allocation_id` | 1 : N |
| `payment_allocations` | `payment_allocations` | `reversed_by_allocation_id` | 0/1 : N (pairs) |
| `profiles` | `audit_logs` | `actor_id` | 1 : N |