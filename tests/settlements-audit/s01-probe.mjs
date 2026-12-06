import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const bmr = (await q(`select id,bmr_number,status from public.bmr_accounts where bmr_number = 307`))[0];
  const audits = await q(`select id, action, summary, new_values::text as new_values, created_at::text as created_at from public.audit_logs where entity_id = $1 and summary = 'early settlement completed'`, [bmr.id]);
  console.log('SETTLEMENT AUDITS:');
  for (const a of audits) console.log(JSON.stringify(a));
  const t = audits[0].created_at;
  const pays = await q(`select id, amount, status, notes, receipt_number, created_at::text as created_at from public.payments where bmr_id = $1 and created_at = $2::timestamptz order by receipt_number`, [bmr.id, t]);
  console.log('PAYMENTS SAME TS:');
  for (const p of pays) console.log(JSON.stringify(p));
  const payAudits = await q(`select a.entity_id, a.summary, a.new_values::text as new_values, a.created_at::text as created_at from public.audit_logs a where a.entity_type='payments' and a.action='CREATE' and a.created_at = $1::timestamptz order by a.summary`, [t]);
  console.log('PAYMENT-CREATE AUDITS SAME TS:');
  for (const a of payAudits) console.log(JSON.stringify(a));
  const allSame = await q(`select action, entity_type, entity_id, summary, new_values::text as new_values, created_at::text as created_at from public.audit_logs where created_at = $1::timestamptz order by entity_type, action`, [t]);
  console.log('ALL AUDITS SAME TS:', allSame.length);
  for (const a of allSame) console.log(JSON.stringify(a));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
