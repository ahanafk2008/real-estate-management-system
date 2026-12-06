import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
const BMR307='bef203ed-190c-46f3-a98c-752b4498d91f';
const IDS=['77feecc7-edfb-4eb3-a39c-aec0025786ba','e1642ada-5236-4b78-bd14-1358a6212e5a','5b5b9465-c4a8-439d-9ff6-cdf8cfd1e2fb','0b76f2c5-608a-4e68-a6fd-27cfbab2bf2b','a5f3dfb9-c610-495c-8b75-6aaf7a7eccd0'];
async function main(){
  await c.connect();
  // Which of the 5 payments have their own CREATE payments audit?
  const a = await q(`select entity_id, summary, new_values->>'bmr_id' as bmr_id from public.audit_logs where entity_type='payments' and action='CREATE' and entity_id = any($1)`, [IDS]);
  console.log('CREATE audits for the 5 BMR-307 payments:', a.length);
  for (const r of a) console.log(JSON.stringify(r));
  // settlement audit new_values
  const s = await q(`select new_values::text from public.audit_logs where entity_id=$1 and summary='early settlement completed'`, [BMR307]);
  console.log('settlement audit new_values:', JSON.stringify(s));
  // any audit row anywhere referencing the true settlement payment id?
  const refs = await q(`select entity_type, action, summary, new_values::text as nv from public.audit_logs where new_values::text like '%77feecc7%' or summary like '%77feecc7%'`, []);
  console.log('audits referencing true settlement payment id:', refs.length);
  for (const r of refs) console.log(JSON.stringify(r));
  // any audit row referencing the false-positive payment id
  const refs2 = await q(`select entity_type, action, summary from public.audit_logs where new_values::text like '%e1642ada%' or summary like '%e1642ada%'`, []);
  console.log('audits referencing false-positive payment id:', refs2.length);
  for (const r of refs2) console.log(JSON.stringify(r));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
