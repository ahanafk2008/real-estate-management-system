import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  for (const t of ['land_registrations','settlement_cancellation_marker','notifications']) {
    const cols = await q(`select column_name, data_type from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`, [t]);
    console.log(t.toUpperCase()+' COLS:', JSON.stringify(cols));
  }
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
