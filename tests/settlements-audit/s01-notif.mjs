import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const n = await q(`select id, type, title, entity_type, entity_id, link_path, metadata::text as metadata, created_at::text as created_at from public.notifications where link_path ilike '%settlement%' or metadata::text ilike '%settlement%' limit 20`);
  console.log('SETTLEMENT NOTIFICATIONS:', n.length);
  for (const r of n) console.log(JSON.stringify(r));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
