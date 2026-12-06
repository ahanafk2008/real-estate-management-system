\set VERBOSITY verbose
reset role;
select set_config(''request.jwt.claim.sub'', ''00000000-0000-0000-0000-000000000001'', false);
select set_config(''request.jwt.claim.role'', ''authenticated'', false);
set role authenticated;
select public.rls_scenario_admin();
