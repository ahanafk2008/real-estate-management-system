// S-02 AUDIT-ONLY (read-only): full cancel-audit inventory + BMR 230/218 payment ids.
import pg from 'pg';
const c = new pg.Client({ host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres' });
const q = (t, p) => c.query(t, p).then((r) => r.rows);

async function main() {
  await c.connect();
  const audits = await q(`
    select b.bmr_number, c.created_at as cancel_ts, c.new_values->>'settlement_payment_id' as named,
           p.id as pay_id, p.bmr_id as pay_bmr, p.status as pay_status, p.payment_date::text as pay_date
      from public.audit_logs c
      left join public.bmr_accounts b on b.id = c.entity_id
      left join public.payments p on p.id = (c.new_values->>'settlement_payment_id')::uuid
     where c.entity_type='bmr_accounts' and c.action='STATUS_CHANGE'
       and c.summary='settlement cancelled - BMR reopened'
     order by b.bmr_number nulls last, c.created_at`);
  console.log('ALL cancel audits:');
  for (const a of audits) console.log(JSON.stringify(a));

  const bmr230 = await q(`
    select p.id, p.payment_date::text as pay_date, p.status, p.receipt_number, p.created_at
      from public.payments p join public.bmr_accounts b on b.id = p.bmr_id
     where b.bmr_number = 230 and p.status = 'CANCELLED'
     order by p.created_at`);
  console.log('\nBMR 230 cancelled payments:');
  for (const p of bmr230) console.log(JSON.stringify(p));

  const bmr218 = await q(`
    select p.id, p.payment_date::text as pay_date, p.status, p.receipt_number, p.created_at
      from public.payments p join public.bmr_accounts b on b.id = p.bmr_id
     where b.bmr_number = 218 and p.status = 'CANCELLED'
     order by p.created_at`);
  console.log('\nBMR 218 cancelled payments:');
  for (const p of bmr218) console.log(JSON.stringify(p));
  await c.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await c.end(); } catch {} process.exit(1); });
