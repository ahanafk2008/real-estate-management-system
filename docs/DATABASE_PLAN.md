# Database Plan

> Status: **PLANNING ONLY (Stage 2 Revision).** No database tables have been
> created yet. This document is the high-level plan.
>
> **Superseded in detail by** `docs/DATABASE_ARCHITECTURE.md` (authoritative
> schema) and `docs/FINANCIAL_RULES.md` (authoritative algorithms), which were
> revised for the client's confirmed requirements (REQ 1–20). Where this plan
> differs, the architecture/financial documents win. The entity list below is
> kept in sync with the revised design at a high level.
>
> Migration files will be written when database implementation begins — after
> the open items marked **REQUIRES CLIENT CONFIRMATION** are resolved.

## Conventions

- Money is stored as `numeric(14,2)` (taka) to avoid floating-point errors.
- Financial rows are never hard-deleted. See `trash / recovery` below.
- All tables include `created_at` and `updated_at` timestamps.
- Primary keys are UUIDs; business identifiers (BMR number, plot number) are
  separate unique columns, never the PK.

## Planned entities (revised)

### `profiles`

Staff who operate the system (Supabase Auth-backed). Identifies who performs
actions.

### `customers`

The people the company deals with (current + past owners). One customer has
many BMRs, many customer documents, and appears in ownership history.

### `nominees`

Optional per customer (zero or one). Nominee data is not mandatory, including
for previous owners. (REQ 8)

### `projects`

The land projects. Multiple projects are supported; the current priority is the
existing project. A purchase in another project gets a new BMR. (REQ 7)

### `properties`

The plots/units. Each plot is its own row; plots stay separate even when held by
the same BMR. Properties belong to a project.

### `bmr_accounts`

The BMR — the unique account identifier and **financial unit**. Holds the
**auto-generated serial BMR number** (`integer`, unique, from `bmr_number_seq`,
starts at 100, unbounded, never reused), project, current owner, the fixed
per-installment amount, and the 50-installment count. Cancellable but never
deleted or reactivated.

### `bmr_properties`

The per-plot link of a BMR (one row per plot), carrying booking date and
per-plot booking money. Renamed from the earlier `bookings`; it holds **no
installment schedule** (the schedule is BMR-wide).

### `installments`

The **one shared 50-installment schedule per BMR**, numbered 1–50, covering all
of the BMR's plots. Tracks number, amount, paid/unpaid state, and remaining
balance. No due dates. (REQ 1, REQ 5)

### `development_charges`

Multiple separate charges per BMR (optional per-plot attribution), paid through
payment allocations, never merged into installments. (REQ 3)

### `payments`

Money received from a customer, regardless of method. Method-required details
per REQ 6 (Cash: amount+date; Cheque: +cheque number+bank; Mobile Banking:
+provider+transaction reference; Bank: no extra fields). Never deleted;
CANCELLED/BOUNCED are terminal; admin edits recalculate allocation atomically.

### `payment_allocations`

The normalized, admin-driven link between a payment and what it pays off
(BOOKING / INSTALLMENT / DEV_CHARGE). Supports one payment covering many
purposes and many plots of the same BMR. Reversals are paired rows, never
deletes.

### `refunds` (added)

Money returned to the customer after cancellation — amount, date, method,
related payment, reason, approving admin, audit history. Reverses allocations
via `refund_allocations`; the original payment is never deleted. (REQ 12)

### `refund_allocations` (added)

The link between a refund and the specific payment allocations it reverses, so
"original payment + refund" is fully reconstructable. (REQ 12)

### `ownership_history`

The chronological owner periods of a BMR. BMR stays the same across transfers;
previous owners are preserved. (REQ 16)

### `customer_documents`, `bmr_documents`

Versioned metadata for files in storage. JPG/PNG/PDF, max 5 MB, versioned.

### `audit_logs`

Immutable record of important changes (who/what/when/old/new), written inside
the same transaction as financial operations. Payment edits record the original
value. (REQ 10)

### `trash / recovery`

Soft-deleted records and their 90-day recovery (`deleted_records`). Financial
history is excluded from deletion flows.

## Deliberately not planned

The following are intentionally out of scope: MongoDB, Redis, Docker,
Kubernetes, microservices, a separate backend service, and GraphQL. The
architecture remains a single Next.js application backed by Supabase.

## Open items before implementation

All items marked **REQUIRES CLIENT CONFIRMATION** in
`docs/BUSINESS_RULES.md` and `docs/DATABASE_ARCHITECTURE.md` §22 must be
resolved first — notably booking-money adjustment and the post-cancellation
property status. (BMR-number format and late-fee rules are now resolved by the
final confirmation.)