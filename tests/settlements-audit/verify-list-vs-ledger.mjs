// AUDIT-ONLY: compare the rendered settlements list amounts with v_bmr_ledger.
import fs from 'node:fs';
import pg from 'pg';
import { OUT } from './lib.mjs';

const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

const num = (s) => Number(String(s || '').replace(/[^0-9.]/g, ''));

async function main() {
  await client.connect();
  const rows = await sql(
    `select l.bmr_number, l.total_paid, l.total_payable
       from public.v_bmr_ledger l
      where l.bmr_id in (select entity_id from public.audit_logs
                          where entity_type='bmr_accounts' and action='STATUS_CHANGE'
                            and summary='early settlement completed')`
  );
  const ledger = new Map(rows.map((r) => [r.bmr_number, r]));
  const list = JSON.parse(fs.readFileSync(`${OUT}\\probe-link-map.json`, 'utf8'));
  let checked = 0;
  let mismatch = 0;
  for (const r of list) {
    const m = /BMR (\d+)/.exec(r.text);
    if (!m) continue;
    const n = Number(m[1]);
    const l = ledger.get(n);
    if (!l) continue;
    const cells = [...r.text.matchAll(/৳([\d,.]+)/g)].map((x) => num(x[1]));
    const paid = cells[0];
    const payable = cells[1];
    const okPaid = Math.abs(paid - Number(l.total_paid)) < 0.005;
    const okPayable = Math.abs(payable - Number(l.total_payable)) < 0.005;
    checked++;
    if (!okPaid || !okPayable) {
      mismatch++;
      console.log(`MISMATCH BMR ${n}: list paid=${paid} payable=${payable} | ledger paid=${l.total_paid} payable=${l.total_payable}`);
    }
  }
  console.log(`list-vs-ledger: checked=${checked} mismatches=${mismatch}`);
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
