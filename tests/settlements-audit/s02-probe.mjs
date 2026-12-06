// S-02 AUDIT-ONLY (read-only): prove the explicit cancellation-pairing relationship
//   cancel audit row (new_values.settlement_payment_id)  <->  settlement payment
// and print, per cancelled settlement, the settlement event, its own cancel audit
// timestamp, and the BMR-level "latest cancel" value the old code would have used.
import pg from 'pg';
const c = new pg.Client({ host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres' });
const q = (t, p) => c.query(t, p).then((r) => r.rows);

async function main() {
  await c.connect();

  const cancels = await q(`
    select c.id, c.entity_id as bmr_id, b.bmr_number, c.created_at as cancel_ts,
           c.new_values->>'settlement_payment_id' as named_payment_id
      from public.audit_logs c
      left join public.bmr_accounts b on b.id = c.entity_id
     where c.entity_type='bmr_accounts' and c.action='STATUS_CHANGE'
       and c.summary='settlement cancelled - BMR reopened'
     order by b.bmr_number nulls last, c.created_at`);
  console.log('cancel audits:', cancels.length,
    '| named:', cancels.filter((r) => r.named_payment_id).length,
    '| unnamed:', cancels.filter((r) => !r.named_payment_id).length);

  const rows = await q(`
    select b.bmr_number, p.id as payment_id, p.payment_date, p.status, p.created_at as pay_ts,
           s.created_at as settle_audit_ts,
           c.created_at as cancel_audit_ts,
           (select max(c2.created_at) from public.audit_logs c2
             where c2.entity_type='bmr_accounts' and c2.action='STATUS_CHANGE'
               and c2.summary='settlement cancelled - BMR reopened' and c2.entity_id = b.id) as bmr_latest_cancel
      from public.audit_logs c
      join public.payments p on p.id = (c.new_values->>'settlement_payment_id')::uuid
      join public.bmr_accounts b on b.id = c.entity_id
      left join public.audit_logs s on s.entity_type='bmr_accounts' and s.action='STATUS_CHANGE'
        and s.summary='early settlement completed' and s.entity_id = p.bmr_id and s.created_at = p.created_at
     where c.entity_type='bmr_accounts' and c.action='STATUS_CHANGE'
       and c.summary='settlement cancelled - BMR reopened'
     order by b.bmr_number, c.created_at`);

  console.log('\nPAIRING (cancel audit named payment -> settlement event):');
  for (const r of rows) {
    const same = r.settle_audit_ts && r.pay_ts.getTime() === r.settle_audit_ts.getTime();
    const own = r.cancel_audit_ts.getTime() === r.bmr_latest_cancel.getTime();
    console.log(
      `BMR ${r.bmr_number} pay ${r.payment_id.slice(0, 8)} ${r.status}`,
      `| payment_date ${r.payment_date.toISOString().slice(0, 10)}`,
      `| settle audit ${r.settle_audit_ts ? r.settle_audit_ts.toISOString() : 'NONE'} (bound=${same})`,
      `| OWN cancel ${r.cancel_audit_ts.toISOString()}`,
      `| bmr-latest cancel ${r.bmr_latest_cancel.toISOString()} (own=${own})`
    );
  }

  const dangling = await q(`
    select count(*)::int n from public.audit_logs c
     where c.entity_type='bmr_accounts' and c.action='STATUS_CHANGE'
       and c.summary='settlement cancelled - BMR reopened'
       and not exists (select 1 from public.payments p where p.id = (c.new_values->>'settlement_payment_id')::uuid)`);
  const duplicate = await q(`
    select new_values->>'settlement_payment_id' as pay, count(*)::int n
      from public.audit_logs
     where entity_type='bmr_accounts' and action='STATUS_CHANGE'
       and summary='settlement cancelled - BMR reopened'
     group by 1 having count(*) > 1`);
  console.log('\ndangling cancel refs:', dangling[0].n, '| payments named by >1 cancel audit:', duplicate.length);
  await c.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await c.end(); } catch {} process.exit(1); });
