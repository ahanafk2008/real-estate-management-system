// AUDIT-ONLY: which accounts exist in the demo company (for staff-vs-admin live test).
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
async function main() {
  await client.connect();
  const rows = await client.query(
    `select p.role, p.is_active, p.full_name, u.email
       from public.profiles p
       join auth.users u on u.id = p.id
      where p.company_id = '78554339-0871-4bfc-8dc5-e93f74713d0f'
      order by p.role, u.email`);
  for (const r of rows.rows) console.log(r.role, r.is_active ? 'active' : 'inactive', r.email, '|', r.full_name);
  await client.end();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
