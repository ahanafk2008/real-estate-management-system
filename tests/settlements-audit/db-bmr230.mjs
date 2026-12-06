// AUDIT-ONLY: BMR 230 settlement payments vs their cancellation audits.
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
async function main() {
  await client.connect();
  const payments = await client.query(
    `select p.id, p.payment_date, p.created_at, p.status, p.notes
       from public.payments p join public.bmr_accounts b on b.id = p.bmr_id
      where b.bmr_number = 230 order by p.created_at`);
  for (const x of payments.rows) {
    console.log(x.id.slice(0, 8), 'payment_date=' + x.payment_date.toISOString().slice(0, 10),
      'created=' + x.created_at.toISOString(), x.status, JSON.stringify((x.notes || '').slice(0, 45)));
  }
  const cancels = await client.query(
    `select created_at from public.audit_logs
      where entity_id = (select id from public.bmr_accounts where bmr_number = 230)
        and summary = 'settlement cancelled - BMR reopened' order by created_at`);
  console.log('cancel audits:', cancels.rows.map((r) => r.created_at.toISOString()).join(', '));
  const settles = await client.query(
    `select created_at from public.audit_logs
      where entity_id = (select id from public.bmr_accounts where bmr_number = 230)
        and summary = 'early settlement completed' order by created_at`);
  console.log('settlement audits:', settles.rows.map((r) => r.created_at.toISOString()).join(', '));
  await client.end();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
