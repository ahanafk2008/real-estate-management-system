// One-off fixture discovery for the customers mobile audit (safe read-only).
const { Client } = require('pg');
(async () => {
  const c = new Client({ host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres' });
  await c.connect();
  const docs = await c.query(
    'select distinct cd.customer_id, cu.full_name from customer_documents cd join customers cu on cu.id = cd.customer_id where cu.deleted_at is null limit 5'
  );
  console.log('withDocs', JSON.stringify(docs.rows));
  const phones = await c.query(
    'select c.id, c.full_name, count(*)::int as n from customers c join customer_phone_numbers p on p.customer_id = c.id where c.deleted_at is null group by c.id, c.full_name order by n desc limit 3'
  );
  console.log('withPhones', JSON.stringify(phones.rows));
  const total = await c.query('select count(*)::int as n from customers where deleted_at is null');
  console.log('total', total.rows[0].n);
  const longNames = await c.query(
    'select id, full_name from customers where length(full_name) > 25 and deleted_at is null limit 3'
  );
  console.log('longNames', JSON.stringify(longNames.rows));
  await c.end();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
