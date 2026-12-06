import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const r = await q(`select count(*)::int as n from public.payments where receipt_number is null`);
  console.log('payments with null receipt:', JSON.stringify(r));
  const r2 = await q(`select p.id, p.receipt_number, p.notes, b.bmr_number from public.payments p join public.bmr_accounts b on b.id=p.bmr_id where p.receipt_number is null limit 20`);
  for (const x of r2) console.log(JSON.stringify(x));
  // settlement payments (paired by ts) vs receipt null cross-tab
  const r3 = await sql3(q);
  console.log('cross-tab:', JSON.stringify(r3));
  await c.end();
}
async function sql3(q){
  return q(`with sa as (
    select entity_id as bmr_id, created_at from public.audit_logs
     where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed')
   select (p.id in (select ... ) )`);
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
