import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  // Per-BMR settlement/cancel audit counts + candidate payments
  const bmrs = await q(`
    select b.id, b.bmr_number, b.status,
      (select count(*)::int from public.audit_logs a where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE' and a.summary='early settlement completed' and a.entity_id=b.id) as sa,
      (select count(*)::int from public.audit_logs a where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE' and a.summary='settlement cancelled - BMR reopened' and a.entity_id=b.id) as ca
    from public.bmr_accounts b
    where exists (select 1 from public.audit_logs a where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE' and a.summary='early settlement completed' and a.entity_id=b.id)
    order by b.bmr_number`);
  // cancel-named payments
  const named = await q(`select entity_id as bmr_id, new_values->>'settlement_payment_id' as pay from public.audit_logs where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='settlement cancelled - BMR reopened'`);
  const namedSet = new Set(named.map(n=>n.pay));
  console.log('BMRs with settlement audits:', bmrs.length);
  let problems = [];
  for (const b of bmrs){
    const active = b.sa > b.ca;
    const nullPay = await q(`select id, status from public.payments where bmr_id=$1 and receipt_number is null`, [b.id]);
    const candidates = nullPay.filter(p=>!namedSet.has(p.id));
    console.log(`BMR ${b.bmr_number} (${b.status}) sa=${b.sa} ca=${b.ca} active=${active} nullReceiptPayments=${nullPay.length} unnamed=${candidates.length} named=${nullPay.length-candidates.length} -> ${JSON.stringify(candidates)}`);
    if (active && candidates.length !== 1) problems.push(`BMR ${b.bmr_number}: active settlement but ${candidates.length} unnamed receiptless payments`);
    if (!active && candidates.length > 0) problems.push(`BMR ${b.bmr_number}: no active settlement but ${candidates.length} unnamed receiptless payments`);
  }
  // every cancel-named payment must be receiptless + CANCELLED
  for (const n of named){
    const p = (await q(`select id, receipt_number is null as nullr, status from public.payments where id=$1`, [n.pay]))[0];
    if (!p || !p.nullr || p.status !== 'CANCELLED') problems.push(`named payment ${n.pay} unexpected: ${JSON.stringify(p)}`);
  }
  console.log('PROBLEMS:', problems.length ? problems : 'none');
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
