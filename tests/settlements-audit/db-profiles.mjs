// AUDIT-ONLY: roles in the demo company (staff-vs-admin live test feasibility).
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres',
  password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);
async function main() {
  await client.connect();
  const rows = await sql(
    `select email, role, is_active, (mfa_enrolled_at is not null) as mfa
       from public.profiles
      where company_id = '78554339-0871-4bfc-8dc5-e93f74713d0f'
      order by role, email`
  );
  for (const r of rows) console.log(r.role, r.is_active ? 'active' : 'inactive', 'mfa=' + r.mfa, r.email);
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
