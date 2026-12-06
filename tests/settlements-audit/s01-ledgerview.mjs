import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const v = await q(`select pg_get_viewdef('public.v_bmr_ledger'::regclass, true)`);
  console.log(v[0].pg_get_viewdef);
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
