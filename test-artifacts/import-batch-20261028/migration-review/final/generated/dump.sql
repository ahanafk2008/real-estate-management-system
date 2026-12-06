\pset tuples_only on
\pset format unaligned
select '-- ==== ' || p.proname || ' ====' || E'\n' || pg_get_functiondef(p.oid) || E'\n;'
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('create_bmr','record_payment','cancel_bmr','create_development_charge','edit_development_charge','create_registration_charge','edit_registration_charge','void_registration_charge','edit_bmr_property_booking_money','edit_installment_schedule','correct_bmr_financials','create_land_registration','generate_installments','link_plot_to_bmr','early_settlement','settle_bmr','bmr_accounts_guard','create_legacy_bmr_header','promote_legacy_bmr_schedule')
order by p.proname;
