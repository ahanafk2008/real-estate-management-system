# Database Plan

> Status: **PLANNING ONLY.** No database tables have been created yet. This
> document describes the planned entities and their relationships. Migration
> files will be written when database implementation begins.

## Conventions

- Money is stored as an integer amount in the smallest currency unit (e.g.
  taka/paisa) to avoid floating-point errors, unless a decimal column with
  enforced precision is chosen at implementation time.
- Financial rows are never hard-deleted. See `trash / recovery` below.
- All tables include `created_at` and `updated_at` timestamps.

## Planned entities

### `users`

Admin users of the system (Supabase Auth-backed).

- Purpose: identify who performs actions in the system.
- Relationships:
  - One user creates/updates many audit log entries.
  - One user can be recorded as the actor on many payments, transfers, etc.

### `customers`

The people the company deals with.

- Purpose: store customer identity and contact information.
- Relationships:
  - One customer has many BMR accounts.
  - One customer has many customer documents.
  - One customer can appear in ownership history as an owner.

### `bmr_accounts`

BMR is the unique account/profile identifier of the business.

- Purpose: the single profile under which properties, payments, and
  installments are tracked. One customer can hold multiple BMRs.
- Relationships:
  - Belongs to one customer.
  - Has many properties via `bmr_properties`.
  - Has many installments.
  - Has many payments.
  - Has many development charges.
  - Has ownership history.
  - Has many BMR documents.

### `properties`

The plots/units sold by the company.

- Purpose: describe a piece of property (plot/unit), its location, and its
  selling terms.
- Relationships:
  - One property can be linked to many BMR accounts over time via
    `bmr_properties` (because of ownership transfers).

### `bmr_properties`

Join/link between a BMR and a property for a given period.

- Purpose: record which property belongs to which BMR, including the period of
  ownership.
- Relationships:
  - Belongs to one BMR account.
  - Belongs to one property.
  - Supports ownership transfer history (a property may move from one BMR to
    another while each BMR keeps its own history).

### `installments`

The 50 monthly installments of a BMR.

- Purpose: track each of the 50 monthly installments for a BMR, their
  scheduled dates, amounts, and paid status. Booking money is **not** part of
  the 50 installments.
- Relationships:
  - Belongs to one BMR account.
  - Has many payment allocations.

### `payments`

Money received from a customer.

- Purpose: record each incoming payment regardless of method (cash, cheque,
  mobile banking, bank). Payments are never physically deleted.
- Statuses planned: e.g. `RECEIVED`, `ALLOCATED`, `CANCELLED`, `BOUNCED`.
- Relationships:
  - Belongs to one BMR account.
  - Has many payment allocations.
  - Has optional cheque/bank/transaction details.

### `payment_allocations`

The link between a payment and what it pays off.

- Purpose: record how each payment was split across installments and/or
  development charges.
- Relationships:
  - Belongs to one payment.
  - Optionally belongs to one installment.
  - Optionally belongs to one development charge.
  - Allocation reversal (e.g. for bounced cheques) is tracked here.

### `development_charges`

Development charges on a BMR.

- Purpose: record development charges separately from installments. They can
  vary and may be paid once or in parts.
- Relationships:
  - Belongs to one BMR account.
  - Paid through payment allocations.

### `ownership_history`

The history of who owned a property/BMR and when.

- Purpose: record ownership transfers. The BMR stays the same after a transfer;
  previous and new owner information remains available.
- Relationships:
  - Belongs to one BMR account.
  - References previous and new owner (customer) information.

### `customer_documents`

Documents attached to a customer.

- Purpose: store and version customer paperwork (e.g. NID, agreements).
- Allowed types: JPG, PNG, PDF. Maximum size 5 MB. Supports versioning.
- Relationships:
  - Belongs to one customer.

### `bmr_documents`

Documents attached to a BMR account.

- Purpose: store and version BMR paperwork (e.g. transfer documents, receipts).
- Allowed types: JPG, PNG, PDF. Maximum size 5 MB. Supports versioning.
- Relationships:
  - Belongs to one BMR account.

### `audit_logs`

A record of important changes.

- Purpose: log who changed what and when, so that important changes can be
  audited and, if necessary, undone.
- Relationships:
  - References the acting user.
  - References the affected record (by table and record id).

### `trash / recovery`

Soft-deleted records and their recovery.

- Purpose: when a record is "deleted", it is moved to (or flagged in) a
  recoverable state for 90 days. After 90 days the data may be permanently
  removed. Financial history is excluded from normal deletion flows.
- Relationships:
  - Records reference the original table/record and the deletion time and
    actor.

## Deliberately not planned

The following are intentionally out of scope for this plan: MongoDB, Redis,
Docker, Kubernetes, microservices, a separate backend service, and GraphQL.
The architecture remains simple: a single Next.js application backed by
Supabase.
