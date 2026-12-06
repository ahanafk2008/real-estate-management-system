\pset tuples_only on
\pset format unaligned
select '-- ==== ' || c.relname || ' ====' || E'\n' || pg_get_viewdef(c.oid, true) || E'\n;' from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('v_bmr_ledger','v_installments_with_payment_state','v_development_charges_with_payment_state') order by c.relname;
