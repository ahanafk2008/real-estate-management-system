-- 00035: extend allocation_type with the REG_CHARGE value.
--
-- Registration charges are a first-class financial category (paid through the
-- existing payments + payment_allocations ledger, never a parallel system).
-- This migration only adds the enum value; it must be its own transaction
-- because PostgreSQL cannot USE a newly added enum value inside the same
-- transaction that added it (00036 adds the CHECK constraints and functions
-- that reference it).

alter type public.allocation_type add value if not exists 'REG_CHARGE' after 'DEV_CHARGE';
