// Compact console summary of an audit result file.
// usage: node tests/mobile-payments-audit/analyze.mjs sweep-list-results.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const name = process.argv[2] || 'sweep-list-results.json';
const r = JSON.parse(fs.readFileSync(path.join(here, name), 'utf8'));
const rows = Object.entries(r.base || {});
console.log(`== ${name}: ${rows.length} viewports, ${(r.problems || []).length} problem records, generated ${r.generatedAt}`);
const L = r.ledgers || [];
console.log(`ledger totals: consoleErrors=${L.reduce((a, b) => a + (b.ce || 0), 0)} pageErrors=${L.reduce((a, b) => a + (b.pe || 0), 0)} http>=400=${L.reduce((a, b) => a + (b.bad || []).length, 0)}`);
const bads = new Set();
for (const l of L) for (const b of l.bad || []) bads.add(`${l.viewport} ${b}`);
if (bads.size) console.log('HTTP>=400 detail:\n' + [...bads].join('\n'));
for (const [k, v] of rows) {
  const line = [];
  if (v.list) {
    const f = v.list.facts;
    line.push(`h1=${f.h1} chips=${f.chips.length} cards=${f.cards} table=${f.desktopTable.present ? 'yes(' + f.desktopTable.cols + 'c/' + f.desktopTable.rows + 'r)' : 'no'} sub="${f.subtitle}" recBtn=${f.recordBtn ? 'y' : 'n'} scrollH=${f.scrollH}`);
  }
  if (v.hit) line.push(`hitSub="${v.hit.facts.subtitle}"`);
  if (v.miss) line.push(`missEmpty=${v.miss.facts.emptyState}`);
  if (v.p2) line.push(`p2="${v.p2.facts.paginationText}"`);
  if (v.active) line.push(`activeRows=${Object.keys(v.active.f.rows || {}).length} acts=${(v.active.F || v.active.f.actions || []).map((a) => a.text).join('/')}`);
  if (v.dialog) line.push(`dlg="${v.dialog.f.title}" panel=${JSON.stringify(v.dialog.f.panelRect)}`);
  console.log(`${k}: ${line.join(' | ')}`);
}
if ((r.problems || []).length) {
  console.log('\n-- problems --');
  for (const p of r.problems) console.log(`${p.viewport}: ${(p.problems || []).join(' ;; ')}`);
}
