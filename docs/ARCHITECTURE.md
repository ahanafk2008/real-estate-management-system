# Architecture

## Overview

```text
User
 ↓
Next.js + TypeScript
 ↓
Supabase
 ├── PostgreSQL
 ├── Authentication
 └── Storage
```

- **Next.js + TypeScript** serves the responsive web application. It runs on
  Vercel-compatible hosting.
- **Supabase** provides the backend platform:
  - **PostgreSQL** — the primary database.
  - **Authentication** — Supabase Auth for admin sign-in.
  - **Storage** — for customer and BMR documents.

## Source of truth

**PostgreSQL is the source of truth for all financial information.** Payment
amounts, installment balances, allocations, and ownership history are stored in
and computed from the database. The application never treats browser state as
authoritative.

## Financial transactions

Important financial operations must eventually run inside **safe database
transactions**. A transaction must either complete fully or roll back
completely, so that money-moving operations such as payment allocation and
cheque-bounce reversal cannot leave partial or inconsistent state.

## Rules for data access

- Client-side (browser) code talks to Supabase only through the public
  `anon` client with Row Level Security.
- The Supabase `service_role` key is never exposed to the browser. It may only
  be used server-side (or in database functions) where appropriate.
- Financial calculations are validated server-side and, where possible,
  database-side. Client-supplied payment amounts are never trusted.

## Deleted records

Financial history is never physically deleted through normal operations.
Records are soft-deleted or marked `CANCELLED`/`BOUNCED` and remain in history,
with a 90-day recovery window.
