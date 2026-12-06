import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const fmt = await q(`select created_at::text as cts, pg_typeof(created_at)::text as t from public.payments limit 1`);
  console.log('payments.created_at sample:', JSON.stringify(fmt));
  const evCount = await q(`select count(*)::int as n, count(distinct entity_id)::int as d from public.audit_logs
    where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed'`);
  console.log('settlement audit rows / distinct entity_id:', JSON.stringify(evCount));
  const missing = await q(`select count(*)::int as n from (select distinct entity_id as id from public.audit_logs
      where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed') x
    left join public.bmr_accounts b on b.id = x.id where b.id is null`);
  console.log('settlement audits whose BMR row is missing:', JSON.stringify(missing));
  const bound = await q(`
    with ev as (
      select entity_id as bmr_id, created_at as ev_ts from public.audit_logs
       where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed'),
    cand as (select p.id, p.bmr_id, p.created_at, p.status from public.payments p where p.receipt_number is null),
    grouped as (
      select e.bmr_id, e.ev_ts, count(c.id)::int as n,
             (array_agg(c.id) filter (where c.id is not null))[1] as pid,
             (array_agg(c.status) filter (where c.id is not null))[1] as st
        from ev e left join cand c on c.bmr_id = e.bmr_id and c.created_at = e.ev_ts
       group by 1,2)
    select b.bmr_number, g.bmr_id, g.ev_ts::text as ts, g.n, g.pid, g.st
      from grouped g join public.bmr_accounts b on b.id = g.bmr_id
     where g.n = 1 order by b.bmr_number`);
  console.log('resolved (n=1) events:', bound.length);
  for (const r of bound) console.log(' ', r.bmr_number, r.st, r.pid, r.ts);
  const nullev = await q(`
    with ev as (select entity_id as bmr_id, created_at as ev_ts from public.audit_logs
      where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed'),
    cand as (select p.id, p.bmr_id, p.created_at from public.payments p where p.receipt_number is null)
    select b.bmr_number, count(c.id)::int as n from ev e join public.bmr_accounts b on b.id=e.bmr_id
      left join cand c on c.bmr_id=e.bmr_id and c.created_at=e.ev_ts group by 1 having count(c.id) <> 1 order by 1`);
  console.log('events whose receiptless-candidate count <> 1:', JSON.stringify(nullev));
  const pays = await q(`
    with ev as (select entity_id as bmr_id, created_at as ev_ts from public.audit_logs
      where entity_type='bmr_accounts' and action='STATUS_CHANGE' and summary='early settlement completed')
    select p.id, b.bmr_number, p.status, (p.receipt_number is null) as no_receipt,
           (p.receipt_number) as receipt,
           exists(select 1 from ev e where e.bmr_id=p.bmr_id and e.ev_ts=p.created_at) as ts_match,
           (select count(*)::int from public.payments q2 where q2.receipt_number is null and q2.bmr_id=p.bmr_id and q2.created_at=p.created_at) as event_candidates
      from public.payments p join public.bmr_accounts b on b.id=p.bmr_id
     where p.bmr_id in (select distinct bmr_id from ev) order by b.bmr_number, p.created_at`);
  console.log('payments on settled BMRs:', pays.length);
  const trueSettlements = pays.filter(p=>p.no_receipt && p.ts_match && p.event_candidates===1);
  const ordinary = pays.filter(p=>!(p.no_receipt && p.ts_match && p.event_candidates===1));
  console.log('  true settlement payments (rule):', trueSettlements.length,
    '| active:', trueSettlements.filter(p=>p.status==='ACTIVE').length,
    '| cancelled:', trueSettlements.filter(p=>p.status==='CANCELLED').length);
  console.log('  ordinary payments that must NOT resolve:', ordinary.length,
    '| receipted:', ordinary.filter(p=>!p.no_receipt).length,
    '| receiptless-outside-event:', ordinary.filter(p=>p.no_receipt && !p.ts_match).length,
    '| receiptless-ambiguous:', ordinary.filter(p=>p.no_receipt && p.ts_match && p.event_candidates!==1).length);
  console.log('  sample receipted ordinary:', JSON.stringify(ordinary.filter(p=>!p.no_receipt).slice(0,3)));
  console.log('  receiptless-outside-event:', JSON.stringify(ordinary.filter(p=>p.no_receipt && !p.ts_match)));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
