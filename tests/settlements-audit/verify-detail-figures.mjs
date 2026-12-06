// AUDIT-ONLY: compare rendered settlement detail figures with ledger + payment.
import fs from 'node:fs';
import pg from 'pg';
import { OUT } from './lib.mjs';

const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

const ids = {
  'settlement details (BMR 227)': '25737291-9771-41ae-a1ec-86bddcbbade3',
  'settlement details (BMR 218 cancelled)': '2385e0ac-a714-4f42-b5bc-fa87895c94e5',
};

async function main() {
  await client.connect();
  const scrape = JSON.parse(fs.readFileSync(`${OUT}\\probe-detail-scrape.json`, 'utf8'));
  for (const [label, page] of Object.entries(scrape)) {
    console.log('==', label, '==');
    console.log(JSON.stringify(page).slice(0, 900));
  }
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
