# Project Overview

**Real Estate Management System**

An internal management system for a small real-estate company in Bangladesh.

## Purpose

The system manages the complete lifecycle of a real-estate business's accounts
and payments in one place. It is designed for company staff only and will be
used from Android phones, Windows PCs, and laptops, so the interface must be
responsive.

## What the system manages

- **Customers** — people who buy or transfer ownership of property.
- **BMR accounts** — the unique account/profile identifier used for every
  customer deal.
- **Properties / plots** — land and units sold by the company.
- **Booking money** — the initial payment made when booking a property.
- **50 monthly installments** — the fixed installment schedule for a BMR.
- **Development charges** — separate, variable charges for development costs.
- **Payments** — money received from customers.
- **Payment allocations** — how a received payment is applied to installments
  and development charges.
- **Bounced cheques** — cheques that fail and how they are handled.
- **Ownership transfers** — transfer of a property from one owner to another.
- **Customer documents** — paperwork attached to a customer.
- **BMR documents** — paperwork attached to a BMR account.
- **Project map** — visual layout of the project/plots.
- **Audit history** — a record of important changes made in the system.
- **90-day deleted-record recovery** — soft-deleted records that can be
  restored.

## Users

The system is administered internally. Only authorized admin staff operate the
system. Customer information must never be publicly accessible.

## Status

This is a foundation-stage document. The development environment, project
structure, and planning documentation are in place. No business features have
been built yet.

## Related documents

- `docs/ARCHITECTURE.md` — system architecture and technology stack.
- `docs/DATABASE_PLAN.md` — planned database entities and relationships.
- `docs/BUSINESS_RULES.md` — confirmed business rules.
- `docs/SECURITY_PRINCIPLES.md` — security principles.
