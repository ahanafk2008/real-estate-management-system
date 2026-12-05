-- 00091: expand company_id_insert_guard to all ROOT business tables that have company_id
--
-- The company_id_insert_guard trigger (00070) was initially applied only to
-- root tables: projects, properties, customers, bmr_accounts, land_registrations.
-- Child tables (installments, development_charges, payments, payment_allocations,
-- refunds, refund_allocations, ownership_history, nominees, customer_documents,
-- bmr_documents, customer_phone_numbers, registration_charges,
-- settlement_cancellation_marker, notifications, bmr_properties) do NOT have
-- a company_id column - they inherit company membership through their parent
-- (bmr_accounts, customers, etc.). Therefore, the trigger cannot be applied
-- to them and this migration is a no-op for those tables.
--
-- This migration explicitly lists only the root tables that have company_id
-- to ensure the guard is applied consistently.

do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations'
  ]
  loop
    execute format('drop trigger if exists trg_%s_company_default on public.%I', t, t);
    execute format(
      'create trigger trg_%s_company_default before insert on public.%I for each row execute function public.company_id_insert_guard()',
      t, t
    );
  end loop;
end $$;

-- Also add owner_id_immutable_guard to root tables that have owner_id
do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations'
  ]
  loop
    execute format('drop trigger if exists trg_%s_owner_immutable on public.%I', t, t);
    execute format(
      'create trigger trg_%s_owner_immutable before update on public.%I for each row execute function public.owner_id_immutable_guard()',
      t, t
    );
  end loop;
end $$;

-- comment on migration 00091 is 'Ensure company_id_insert_guard and owner_id_immutable_guard on all root tables';
