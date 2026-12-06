// Validates sweep-list-results.json invariants (chips, subtitle, hit/miss,
// page 2, geometry, ledgers) and prints a PASS/FAIL ledger.
// usage: node tests/mobile-payments-audit/check-list.mjs > logs/check-list.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const r = JSON.parse(fs.readFileSync(path.join(here, 'sweep-list-results.json'), 'utf8'));
const rows = Object.entries(r.base || {});
const out = [];
let fails = 0;
const check = (k, cond, msg) => { if (!cond) { fails++; out.push(`FAIL ${k}: ${msg}`); } };

out.push(`viewports=${rows.length}`);
for (const [k, v] of rows) {
  const f = v.list && v.list.facts ? v.list.facts : {};
  check(k, !!v.list, 'list section missing');
  check(k, /^Payments/.test(f.h1 || ''), `h1=${f.h1}`);
  check(k, (f.chips || []).length === 4, `chips=${(f.chips || []).length}`);
  check(k, /\d+ payments?/.test(f.subtitle || ''), `subtitle=${f.subtitle}`);
  check(k, !!f.recordBtn, 'record button missing');
  check(k, f.emptyState === false, `emptyState=${f.emptyState}`);
  check(k, v.list && v.list.m && v.list.m.docOverflow <= 1, `docOverflow=${v.list && v.list.m && v.list.m.docOverflow}`);
  check(k, v.hit && /\b1 payment\b/.test(((v.hit.facts || {}).subtitle) || ''), `hit subtitle=${v.hit && v.hit.facts.subtitle}`);
  check(k, v.miss && v.miss.facts && v.miss.facts.emptyState === true, 'miss empty state absent');
  check(k, v.p2 && /page 2/.test(((v.p2.facts || {}).paginationText) || ''), `p2 pagination=${v.p2 && v.p2.facts.paginationText}`);
  check(k, v.ledger && v.ledger.pe === 0, `pageErrors=${v.ledger && v.ledger.pe}`);
  check(k, (v.problems || []).length === 0, `recorded problems: ${(v.problems || []).join('; ')}`);
}
const L = r.ledgers || [];
out.push(`ledgers=${L.length} consoleErrors=${L.reduce((a, b) => a + (b.ce || 0), 0)} pageErrors=${L.reduce((a, b) => a + (b.pe || 0), 0)} http>=400=${L.reduce((a, b) => a + (b.bad || []).length, 0)}`);
out.push(fails === 0 ? 'ALL CHECKS PASS' : `FAILURES: ${fails}`);
console.log(out.join('\n'));
