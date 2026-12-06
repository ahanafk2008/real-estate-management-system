import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  // BMR 243 detail: both receiptless payments
  const b243 = (await q(`select id from public.bmr_accounts where bmr_number=243`))[0];
  const pays = await q(`select p.id, p.amount, p.status, p.notes, p.payment_date::text as pdate, p.created_at::text as cts,
     (select string_agg(a.allocation_type::text||':'||a.amount, ',') from public.payment_allocations a where a.payment_id=p.id) as allocs
     from public.payments p where p.bmr_id=$1 order by p.created_at`, [b243.id]);
  for (const p of pays) console.log('BMR243 PAY:', JSON.stringify(p));
  const audit = await q(`select created_at::text as ts from public.audit_logs where entity_id=$1 and summary='early settlement completed'`, [b243.id]);
  console.log('BMR243 settlement audit ts:', JSON.stringify(audit));
  // dangling cancel refs
  const dang = await q(`select c.entity_id as bmr_id, b.bmr_number, c.new_values->>'settlement_payment_id' as pay, c.created_at::text as ts,
      (select count(*)::int from public.payments p where p.id = (c.new_values->>'settlement_payment_id')::uuid) as pay_exists
    from public.audit_logs c join public.bmr_accounts b on b.id=c.entity_id
    where c.summary='settlement cancelled - BMR reopened' order by b.bmr_number`);
  console.log('CANCEL AUDITS:');
  for (const d of dang) console.log(JSON.stringify(d));
  console.log('total payments:', (await q('select count(*)::int as n from public.payments'))[0].n);
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
