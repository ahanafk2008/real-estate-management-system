// AUDIT-ONLY: correct ACTIVE-BMR ids for the validation probes.
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);
async function main() {
  await client.connect();
  const rows = await sql(
    `select l.bmr_number, l.bmr_id, l.bmr_status, l.total_payable, l.total_paid, l.remaining
       from public.v_bmr_ledger l
      where l.bmr_status = 'ACTIVE'
      order by l.bmr_number limit 12`
  );
  for (const r of rows) console.log(r.bmr_number, r.bmr_id, r.bmr_status, r.total_payable, r.total_paid, r.remaining);
  const inv = await sql(
    `select created_at, actor_id, summary, new_values
       from public.audit_logs where action = 'STAFF_INVITATION_CREATED'
      order by created_at desc limit 3`
  );
  console.log('--- staff invitation audits ---');
  for (const r of inv) console.log(r.created_at.toISOString(), r.actor_id, JSON.stringify(r.summary), JSON.stringify(r.new_values).slice(0, 200));
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
