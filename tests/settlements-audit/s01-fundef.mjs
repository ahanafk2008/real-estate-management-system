import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
async function main(){
  await c.connect();
  const r = await c.query(`select pg_get_functiondef('public.early_settlement(uuid,numeric,date,payment_method,uuid,text)'::regprocedure)`);
  const def = r.rows[0].pg_get_functiondef;
  const i = def.indexOf('write_audit');
  console.log(def.slice(i-100, i+500));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
