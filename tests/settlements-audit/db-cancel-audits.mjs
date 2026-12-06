// AUDIT-ONLY: cancel-audit timestamps per BMR + false-positive identity count.
import pg from 'pg';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

async function main() {
  await client.connect();
  const cancel = await sql(`
    select c.entity_id, b.bmr_number, c.created_at
      from public.audit_logs c
      left join public.bmr_accounts b on b.id = c.entity_id
     where c.entity_type='bmr_accounts' and c.action='STATUS_CHANGE'
       and c.summary='settlement cancelled - BMR reopened'
     order by b.bmr_number, c.created_at`);
  console.log('cancel audits:', cancel.length);
  for (const c of cancel) console.log(`  BMR ${c.bmr_number ?? c.entity_id} ${c.created_at.toISOString()}`);

  const id = await sql(`
    with m as (
      select a.entity_id, a.created_at, count(p.id) as matched
        from public.audit_logs a
        join public.payments p on p.bmr_id = a.entity_id and p.created_at = a.created_at
       where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
         and a.summary='early settlement completed'
       group by a.entity_id, a.created_at)
    select count(*)::int as audits_matched,
           sum(matched)::int as matched_payments,
           sum(matched - 1)::int as false_positive_payments,
           count(*) filter (where matched > 1)::int as ambiguous_audits
      from m`);
  console.log('identity:', JSON.stringify(id[0]));

  // Which BMRs have multiple settlement audits (re-settled) and their cancelled tab row dates.
  const multi = await sql(`
    select b.bmr_number, count(*)::int as settlement_audits
      from public.audit_logs a join public.bmr_accounts b on b.id = a.entity_id
     where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
       and a.summary='early settlement completed'
     group by b.bmr_number having count(*) > 1`);
  console.log('BMRs with >1 settlement audit:', JSON.stringify(multi));
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
