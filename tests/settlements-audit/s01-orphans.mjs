import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const orph = await q(`
    with ev as (select id, entity_id, created_at, new_values from public.audit_logs
       where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed')
    select e.id, e.entity_id, e.created_at::text as ts, e.new_values::text as nv,
      (select count(*)::int from public.payments p where p.id = e.entity_id) as as_payment,
      (select count(*)::int from public.refunds r where r.id = e.entity_id) as as_refund,
      (select count(*)::int from public.audit_logs a where a.entity_id = e.entity_id) as audit_refs
      from ev e left join public.bmr_accounts b on b.id = e.entity_id
     where b.id is null order by e.created_at`);
  console.log('orphan settlement audits:', orph.length);
  for (const r of orph) console.log(' ', JSON.stringify(r));
  // do any payments exist at all for those ids?
  const ids = orph.map(o=>o.entity_id);
  const p = await q(`select count(*)::int as n from public.payments where bmr_id = any($1)`, [ids]);
  console.log('payments with bmr_id = orphan ids:', JSON.stringify(p));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
