// AUDIT-ONLY final: confirm no financial mutation from this audit session.
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
async function main() {
  await client.connect();
  const counts = (await client.query(
    `select (select count(*)::int from public.payments) payments,
            (select count(*)::int from public.payment_allocations) allocs,
            (select count(*)::int from public.refunds) refunds,
            (select count(*)::int from public.audit_logs) audits,
            (select count(*)::int from public.bmr_accounts where status='COMPLETED') completed_bmrs`)).rows[0];
  console.log('final counts:', JSON.stringify(counts));
  const recent = (await client.query(
    `select created_at, action, entity_type, summary from public.audit_logs
      where created_at > now() - interval '3 hours'
      order by created_at desc limit 25`)).rows;
  console.log('audits in last 3h:');
  for (const r of recent) console.log(' ', r.created_at.toISOString(), r.action, r.entity_type, JSON.stringify(r.summary));
  await client.end();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
