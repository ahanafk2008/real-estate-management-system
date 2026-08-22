-- 00002: Enum types (value sets per docs/DATABASE_ARCHITECTURE.md section 3).
--
-- Text+CHECK is used where the architecture explicitly specifies a text column
-- with an inline value set (projects.status, development_charges.status,
-- refund_allocations.status).

create type public.user_role as enum ('ADMIN', 'STAFF');
create type public.customer_status as enum ('ACTIVE', 'ARCHIVED');
create type public.bmr_status as enum ('ACTIVE', 'CANCELLED');
create type public.bmr_property_status as enum ('ACTIVE', 'COMPLETED', 'CANCELLED');
create type public.property_status as enum ('AVAILABLE', 'BOOKED', 'SOLD');
create type public.installment_status as enum ('ACTIVE', 'CANCELLED');
create type public.payment_status as enum ('ACTIVE', 'CANCELLED', 'BOUNCED');
create type public.payment_method as enum ('CASH', 'CHEQUE', 'MOBILE_BANKING', 'BANK');
create type public.allocation_type as enum ('BOOKING', 'INSTALLMENT', 'DEV_CHARGE');
create type public.allocation_status as enum ('ACTIVE', 'REVERSED');
create type public.refund_status as enum ('ACTIVE', 'CANCELLED');
create type public.document_type_customer as enum (
  'NID_FRONT', 'NID_BACK', 'PHOTO', 'NOMINEE', 'SUCCESSOR_CERTIFICATE', 'OTHER'
);
create type public.document_type_bmr as enum (
  'BOOKING_FORM', 'TRANSFER', 'RECEIPT', 'REFUND_RECEIPT', 'SUCCESSOR_CERTIFICATE', 'OTHER'
);
