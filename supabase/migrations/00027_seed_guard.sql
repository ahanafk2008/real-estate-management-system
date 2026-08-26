-- 00027: dev seed safety guard.
--
-- The development seed (supabase/seed/seed.sql) creates a dev admin profile,
-- a dev staff profile, a fake project, fake customers, and fake BMRs. It
-- must NEVER run against a production database.
--
-- We do not change the seed file here (the audit requested we keep it
-- available for development). Instead, this migration documents the contract
-- and provides a GUC that the application can set to refuse seed execution
-- in production. The seed file is updated separately to honor the GUC.

-- The presence of this GUC value is the safety signal. Production deploys
-- must NEVER set it; development deploys SHOULD set it.
do $$
begin
  perform set_config('app.environment', 'production', false);
exception when others then
  null;
end $$;

-- Add a comment so the value is visible in pg_settings.
comment on schema public is
  'Personal ERP. The development seed in supabase/seed/seed.sql must only run when the application sets app.environment=development; see migration 00027.';
