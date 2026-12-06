import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const one = async (sql) => (await q(sql))[0].n;
  console.log('payments:', await one('select count(*)::int n from public.payments'));
  console.log('payments max created_at:', (await q('select max(created_at)::text m from public.payments'))[0].m);
  console.log('payment_allocations:', await one('select count(*)::int n from public.payment_allocations'));
  console.log('audit_logs:', await one('select count(*)::int n from public.audit_logs'));
  console.log('settlement-completion audits:', await one(`select count(*)::int n from public.audit_logs where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed'`));
  console.log('settlement-cancel audits:', await one(`select count(*)::int n from public.audit_logs where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='settlement cancelled - BMR reopened'`));
  console.log('receiptless payments:', await one('select count(*)::int n from public.payments where receipt_number is null'));
  console.log('refunds:', await one('select count(*)::int n from public.refunds'));
  console.log('BMR status counts:', JSON.stringify(await q('select status, count(*)::int n from public.bmr_accounts group by 1 order by 1')));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
