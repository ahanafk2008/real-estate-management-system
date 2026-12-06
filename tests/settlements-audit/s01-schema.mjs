import pg from 'pg';
const c = new pg.Client({host:'127.0.0.1',port:54998,user:'postgres',password:'postgres',database:'postgres'});
const q = (t,p)=>c.query(t,p).then(r=>r.rows);
async function main(){
  await c.connect();
  const tables = await q(`select table_name from information_schema.tables where table_schema='public' order by table_name`);
  console.log('TABLES:', tables.map(t=>t.table_name).join(', '));
  const payCols = await q(`select column_name, data_type from information_schema.columns where table_schema='public' and table_name='payments' order by ordinal_position`);
  console.log('PAYMENTS COLS:', JSON.stringify(payCols));
  const allocCols = await q(`select column_name, data_type from information_schema.columns where table_schema='public' and table_name='payment_allocations' order by ordinal_position`);
  console.log('ALLOC COLS:', JSON.stringify(allocCols));
  await c.end();
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});
