import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const rows = await q(`
    with cancel_named as (
      select new_values->>'settlement_payment_id' as pay from public.audit_logs
       where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='settlement cancelled - BMR reopened'),
    settle_ts as (
      select entity_id as bmr_id, created_at from public.audit_logs
       where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed')
    select p.id, b.bmr_number, p.amount, p.receipt_number, p.notes, p.created_at::text as cts,
           (select count(*)::int from cancel_named cn where cn.pay::uuid = p.id) as named,
           (select count(*)::int from settle_ts s where s.bmr_id = p.bmr_id and s.created_at = p.created_at) as at_settle_ts
      from public.payments p join public.bmr_accounts b on b.id = p.bmr_id
     where p.status = 'CANCELLED' order by b.bmr_number, p.created_at`);
  console.log('CANCELLED payments:');
  for (const r of rows) console.log(JSON.stringify(r));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
