const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:54998/postgres' });
  await c.connect();
  console.log('=== applied migrations (tail) ===');
  try {
    const r = await c.query("SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 15");
    r.rows.forEach(row => console.log(row.version, row.name || ''));
  } catch(e){ console.log('schema_migrations read failed:', e.message.slice(0,300)); }
  console.log('\n=== handle_new_user trigger/body check ===');
  try {
    const r2 = await c.query("SELECT tgname, tgenabled FROM pg_trigger WHERE tgname LIKE '%handle_new_user%' OR tgname LIKE '%on_auth_user_created%'");
    console.log('triggers:', JSON.stringify(r2.rows));
    const r3 = await c.query("SELECT proname FROM pg_proc WHERE proname='handle_new_user'");
    console.log('handle_new_user fn present:', r3.rows.length>0);
    if (r3.rows.length>0) {
      const r4 = await c.query("SELECT pg_get_functiondef(oid) AS def FROM pg_proc WHERE proname='handle_new_user' LIMIT 1");
      const def = r4.rows[0].def || '';
      console.log('def len:', def.length);
      console.log('mentions provision_own_company:', def.includes('provision_own_company'));
      console.log('mentions bootstrap_company:', def.includes('bootstrap_company'));
      console.log('mentions invitation_token:', def.includes('invitation_token'));
      console.log('mentions organizations single-active attach:', /organizations.*is_active/i.test(def));
    }
  } catch(e){ console.log('trigger check failed:', e.message.slice(0,300)); }
  console.log('\n=== profiles/organizations counts ===');
  try {
    const rp = await c.query('SELECT count(*) AS n FROM public.profiles');
    console.log('profiles count:', rp.rows[0].n);
    const ro = await c.query('SELECT count(*) AS n FROM public.organizations');
    console.log('organizations count:', ro.rows[0].n);
    const rc = await c.query("SELECT count(*) AS n FROM public.profiles WHERE company_id IS NULL");
    console.log('company-less profiles:', rc.rows[0].n);
  } catch(e){ console.log('count failed:', e.message.slice(0,300)); }
  await c.end();
})();
