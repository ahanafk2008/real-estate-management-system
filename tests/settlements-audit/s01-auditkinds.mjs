import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const s = await q(`select entity_type, action, summary, count(*)::int as n from public.audit_logs where summary ilike '%settlement%' group by 1,2,3 order by n desc`);
  for (const r of s) console.log(JSON.stringify(r));
  console.log('--- distinct entity_type/action overall (counts) ---');
  const d = await q(`select entity_type, action, count(*)::int as n from public.audit_logs group by 1,2 order by n desc limit 40`);
  for (const r of d) console.log(JSON.stringify(r));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
