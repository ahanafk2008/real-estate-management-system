import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
const IDS=['77feecc7-edfb-4eb3-a39c-aec0025786ba','e1642ada-5236-4b78-bd14-1358a6212e5a','5b5b9465-c4a8-439d-9ff6-cdf8cfd1e2fb','0b76f2c5-608a-4e68-a6fd-27cfbab2bf2b','a5f3dfb9-c610-495c-8b75-6aaf7a7eccd0'];
async function main(){
  await c.connect();
  const a = await q(`select entity_type, action, summary, entity_id, created_at::text as ts from public.audit_logs where entity_id = any($1) order by entity_type, action`, [IDS]);
  console.log('audits whose entity_id is one of the 5 payments:');
  for (const r of a) console.log(JSON.stringify(r));
  // BMR 218 overview
  const b218 = (await q(`select id,bmr_number,status from public.bmr_accounts where bmr_number=218`))[0];
  console.log('BMR218', JSON.stringify(b218));
  const sa = await q(`select id, summary, new_values::text as nv, created_at::text as ts from public.audit_logs where entity_id=$1 and summary like '%settlement%' order by created_at`, [b218.id]);
  console.log('BMR218 settlement+cancel audits:');
  for (const r of sa) console.log(JSON.stringify(r));
  const pays = await q(`select id, amount, status, notes, receipt_number, created_at::text as ts from public.payments where bmr_id=$1 order by created_at, receipt_number`, [b218.id]);
  console.log('BMR218 payments:');
  for (const r of pays) console.log(JSON.stringify(r));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
