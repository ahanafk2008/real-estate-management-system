// AUDIT-ONLY: BMR 230's cancelled-settlement payment id (S-02 smoke fixture).
import pg from 'pg';
const client = new pg.Client({ host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres' });
async function main() {
  await client.connect();
  const r = await client.query(
    `select a.new_values->>'settlement_payment_id' as pid, a.created_at, b.bmr_number, b.status
       from public.audit_logs a
       join public.bmr_accounts b on b.id = a.entity_id
      where a.summary = 'settlement cancelled - BMR reopened' and b.bmr_number = 230
      order by a.created_at desc limit 3`
  );
  console.log(JSON.stringify(r.rows, null, 1));
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
