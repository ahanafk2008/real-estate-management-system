import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
const IDS=['77feecc7-edfb-4eb3-a39c-aec0025786ba','e1642ada-5236-4b78-bd14-1358a6212e5a','5b5b9465-c4a8-439d-9ff6-cdf8cfd1e2fb','0b76f2c5-608a-4e68-a6fd-27cfbab2bf2b','a5f3dfb9-c610-495c-8b75-6aaf7a7eccd0'];
async function main(){
  await c.connect();
  const a = await q(`select payment_id, created_at::text as ts, count(*)::int as n from public.payment_allocations where payment_id = any($1) group by 1,2 order by 2`, [IDS]);
  console.log('allocation timestamps per payment:');
  for (const r of a) console.log(JSON.stringify(r));
  const p = await q(`select id, created_at::text as cts, updated_at::text as uts from public.payments where id = any($1)`, [IDS]);
  for (const r of p) console.log(JSON.stringify(r));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
