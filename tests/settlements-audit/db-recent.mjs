// AUDIT-ONLY: what changed recently? (recent audits + payments)
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);
async function main() {
  await client.connect();
  const recent = await sql(
    `select a.created_at, a.action, a.entity_type, a.summary, a.actor_id, b.bmr_number
       from public.audit_logs a
       left join public.bmr_accounts b on b.id = a.entity_id
      where a.created_at > now() - interval '90 minutes'
      order by a.created_at desc limit 40`
  );
  console.log('--- audits in the last 90 minutes ---');
  for (const r of recent) {
    console.log(r.created_at.toISOString(), r.action, r.entity_type, 'bmr=' + (r.bmr_number ?? '-'), JSON.stringify(r.summary));
  }
  const recentPayments = await sql(
    `select p.created_at, p.id, p.amount, p.status, b.bmr_number, p.notes
       from public.payments p join public.bmr_accounts b on b.id = p.bmr_id
      where p.created_at > now() - interval '90 minutes'
      order by p.created_at desc limit 20`
  );
  console.log('--- payments in the last 90 minutes ---');
  for (const r of recentPayments) {
    console.log(r.created_at.toISOString(), r.id.slice(0, 8), r.amount, r.status, 'bmr=' + r.bmr_number, JSON.stringify((r.notes || '').slice(0, 60)));
  }
  const b218 = await sql(
    `select id, bmr_number, status, cancelled_at from public.bmr_accounts where bmr_number = 218`
  );
  console.log('--- BMR 218 ---', JSON.stringify(b218));
  const ledger218 = await sql(
    `select bmr_status, total_payable, total_paid, remaining from public.v_bmr_ledger where bmr_number = 218`
  );
  console.log('--- ledger 218 ---', JSON.stringify(ledger218));
  const audits218 = await sql(
    `select created_at, action, summary from public.audit_logs
      where entity_id = (select id from public.bmr_accounts where bmr_number = 218)
      order by created_at desc limit 8`
  );
  console.log('--- audits for 218 ---');
  for (const r of audits218) console.log(r.created_at.toISOString(), r.action, JSON.stringify(r.summary));
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
