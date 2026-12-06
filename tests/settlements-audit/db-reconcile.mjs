// AUDIT-ONLY: reconcile settlement audits, cancelled payments, cancel audits.
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

async function main() {
  await client.connect();
  const counts = await sql(`
    select
      (select count(*)::int from public.audit_logs
        where entity_type='bmr_accounts' and action='STATUS_CHANGE'
          and summary='early settlement completed') as settlement_audits,
      (select count(*)::int from public.audit_logs
        where entity_type='bmr_accounts' and action='STATUS_CHANGE'
          and summary='settlement cancelled - BMR reopened') as cancel_audits,
      (select count(*)::int from public.payments where status='CANCELLED') as cancelled_payments`);
  console.log('counts:', JSON.stringify(counts[0]));

  const rows = await sql(`
    select b.bmr_number, a.created_at as audit_ts, p.id as payment_id, p.amount, p.status,
           (select count(*)::int from public.payments p2
             where p2.bmr_id = a.entity_id and p2.created_at = a.created_at) as payments_at_ts,
           (select count(*)::int from public.audit_logs c
             where c.entity_type='bmr_accounts' and c.action='STATUS_CHANGE'
               and c.summary='settlement cancelled - BMR reopened'
               and c.entity_id = a.entity_id) as cancel_audits_for_bmr
      from public.audit_logs a
      join public.bmr_accounts b on b.id = a.entity_id
      left join public.payments p on p.bmr_id = a.entity_id and p.created_at = a.created_at
     where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
       and a.summary='early settlement completed'
     order by b.bmr_number, a.created_at`);
  console.log('settlement audits:', rows.length);
  for (const r of rows) {
    console.log(`  BMR ${r.bmr_number} ts=${r.audit_ts.toISOString()} pay=${r.payment_id ? r.payment_id.slice(0, 8) : 'NONE'} amt=${r.amount} status=${r.status} atTs=${r.payments_at_ts} cancelAuditsForBmr=${r.cancel_audits_for_bmr}`);
  }
  const cancel = await sql(`
    select b.bmr_number, c.created_at from public.audit_logs c
      join public.bmr_accounts b on b.id = c.entity_id
     where c.entity_type='bmr_accounts' and c.action='STATUS_CHANGE'
       and c.summary='settlement cancelled - BMR reopened'
     order by b.bmr_number, c.created_at`);
  console.log('cancel audits:', cancel.length);
  for (const c of cancel) console.log(`  BMR ${c.bmr_number} ${c.created_at.toISOString()}`);

  // False positives: payments passing the identity check that are NOT the settlement.
  const fp = await sql(`
    select count(*)::int as fp_payments from (
      select a.entity_id, a.created_at, p.id,
             row_number() over (partition by a.entity_id, a.created_at order by p.id) as rn,
             (select count(*)::int from public.payments p2
               where p2.bmr_id = a.entity_id and p2.created_at = a.created_at) as n
        from public.audit_logs a
        join public.payments p on p.bmr_id = a.entity_id and p.created_at = a.created_at
       where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
         and a.summary='early settlement completed'
    ) t`);
  const total = await sql(`
    select count(*)::int as matched_payments from public.audit_logs a
      join public.payments p on p.bmr_id = a.entity_id and p.created_at = a.created_at
     where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
       and a.summary='early settlement completed'`);
  console.log('payments matching a settlement identity:', total[0].matched_payments,
    '| total settlement audits:', counts[0].settlement_audits);
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
