import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const rows = await q(`
    with sa as (
      select entity_id as bmr_id, created_at from public.audit_logs
       where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed')
    select b.bmr_number, sa.created_at::text as ts, sa.bmr_id,
           count(p.id)::int as matched,
           count(p.id) filter (where p.receipt_number is null)::int as matched_null_receipt,
           (select string_agg(x.id::text, ',') from public.payments x
             where x.bmr_id = sa.bmr_id and x.created_at = sa.created_at and x.receipt_number is null) as null_receipt_ids,
           (select count(*)::int from public.audit_logs c
             where c.entity_type='bmr_accounts' and c.action='STATUS_CHANGE'
               and c.summary='settlement cancelled - BMR reopened' and c.entity_id = sa.bmr_id) as cancelled
      from sa join public.bmr_accounts b on b.id = sa.bmr_id
      left join public.payments p on p.bmr_id = sa.bmr_id and p.created_at = sa.created_at
     group by b.bmr_number, sa.created_at, sa.bmr_id
     order by b.bmr_number`);
  console.log('settlement audits:', rows.length);
  for (const r of rows) console.log(JSON.stringify(r));
  const sums = rows.reduce((a,r)=>({matched:a.matched+r.matched, nulls:a.nulls+r.matched_null_receipt}), {matched:0,nulls:0});
  console.log('TOTALS', JSON.stringify(sums));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
