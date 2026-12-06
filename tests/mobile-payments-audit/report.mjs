// Builds tests/mobile-payments-audit/REPORT.md from the sweep result files.
// usage: node tests/mobile-payments-audit/report.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => { try { return JSON.parse(fs.readFileSync(path.join(here, f), 'utf8')); } catch { return null; } };
const list = load('sweep-list-results.json');
const detail = load('sweep-detail-results.json');
const forms = load('sweep-forms-results.json');
const interact = load('sweep-interact-results.json');
const desktop = load('sweep-desktop-results.json');
const layout = load('layout-results.json');
const dlg = load('sweep-dialog-results.json');
const findingsPath = path.join(here, 'session', 'findings.md');
const findings = fs.existsSync(findingsPath) ? fs.readFileSync(findingsPath, 'utf8') : '_findings pending_';

const L = [];
const p = (s = '') => L.push(s);
const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const led = (r) => {
  const rows = (r && r.ledgers) || [];
  return {
    console: rows.reduce((a, b) => a + (b.ce || 0), 0),
    page: rows.reduce((a, b) => a + (b.pe || 0), 0),
    http: rows.reduce((a, b) => a + (b.bad || []).length, 0),
  };
};

p('# Payments module — forensic mobile audit (read-only)');
p('');
p(`Generated: ${new Date().toISOString()}`);
p('');
p('Environment: Next.js dev server on `http://localhost:3000`, headed Chromium (Playwright),');
p('mobile emulation per viewport (Pixel 8 UA, `isMobile`, `hasTouch`, DPR 3 / 2.625 / 2),');
p('signed in as `admin@rems-dev.test` (TOTP). No application code was modified; no financial');
p('mutation was performed (no cancel / bounce / refund / receipt / payment submit).');
p('');
p('## 1. Coverage');
p('');
p('| Surface | Viewports | Result file |');
p('| --- | --- | --- |');
p(`| Payments list (default, 3 status filters, search hit, search miss, page 2) | 28 | sweep-list-results.json |`);
p(`| Payment detail (ACTIVE, CHEQUE, CANCELLED, BOUNCED, REFUNDED, Finalized/closed-BMR) + cancel/bounce dialogs | 28 | sweep-detail-results.json |`);
p(`| Dialog + status-variant deep pass (bounce/cancel dialogs on CHEQUE, CANCELLED/BOUNCED/REFUNDED/Finalized variants) | 28 | sweep-dialog-results.json |`);
p(`| Record-payment form (picker, wizard step 1/2, method listbox) + edit form + locked edit | 28 | sweep-forms-results.json |`);
p(`| Interaction pass (typing, chips, pager, list→detail, dialogs, wizard step 3/4, 404 probes) | ${Object.keys((interact && interact.base) || {}).length} | sweep-interact-results.json |`);
p(`| Desktop regression (list table mode, detail, dialog, wizard, edit) | 4 | sweep-desktop-results.json |`);
p(`| Layout-mode verification (card list vs table, h-scroll) | 28 | layout-results.json |`);
p('');
const matrix = (list && Object.keys(list.base)) || [];
p('## 2. Viewport matrix (28 mobile)');
p('');
p('| # | Viewport | Orientation | Mobile card list rendered | Table wrapper | Horizontal document scroll |');
p('| --- | --- | --- | --- | --- | --- |');
if (layout) {
  layout.rows.forEach((r, i) => {
    const ly = r.layout || {};
    p(`| ${i} | ${r.viewport} | ${r.viewport.split('x').map(Number)[1] > r.viewport.split('x').map(Number)[0] ? 'portrait' : 'landscape'} | ${ly.list && ly.list.inFlow ? 'yes' : 'NO'} | ${ly.tableWrap ? ly.tableWrap.display : 'n/a'} | ${r.extra && r.extra.hasHorizontalScroll ? 'YES' : 'no'} |`);
  });
} else p('| – | layout-results.json missing | | | | |');
p('');
p(`Matrix source: \`sweep-list.mjs\` (${matrix.length} list viewports).`);
p('');

if (list) {
  p('## 3. Payments list — results per viewport');
  p('');
  p('| Viewport | h1 | Status chips | Cards | Search hit | Search miss | Page 2 | Subtitle | Problems |');
  p('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const [k, v] of Object.entries(list.base)) {
    const f = v.list ? v.list.facts : {};
    p(`| ${k} | ${esc(f.h1)} | ${esc((f.chips || []).length)} | ${esc(f.cards)} | ${esc(v.hit && v.hit.facts.subtitle)} | ${esc(v.miss && v.miss.facts.emptyState ? 'empty state' : 'MISSING')} | ${esc(v.p2 && v.p2.facts.paginationText)} | ${esc(f.subtitle)} | ${esc((v.problems || []).join('; ') || '—')} |`);
  }
  p('');
}
if (detail) {
  p('## 4. Payment detail — results per viewport');
  p('');
  p('| Viewport | h1 | Status row | Action buttons | Cancel dialog panel | ESC closes | Focus restored | Problems |');
  p('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const [k, v] of Object.entries(detail.base)) {
    const a = v.active && v.active.f ? v.active.f : {};
    p(`| ${k} | ${esc(a.h1)} | ${esc(a.rows && a.rows.Status)} | ${esc((a.actions || []).map((x) => x.text).join(' / '))} | ${esc(v.dialog && v.dialog.f ? `${JSON.stringify(v.dialog.f.panelRect)} scroll ${v.dialog.f.panel ? v.dialog.f.panel.scrollH + '/' + v.dialog.f.panel.clientH : ''}` : '—')} | ${esc(v.escClose ? (v.escClose.openDialogs === 0 ? 'yes' : 'NO') : '—')} | ${esc(v.escClose ? v.escClose.active : '—')} | ${esc((v.problems || []).join('; ') || '—')} |`);
  }
  p('');
  p('### 4.1 Status variants (same sweep)');
  p('');
  p('| Viewport | CANCELLED | BOUNCED rows | REFUNDED card | Finalized state |');
  p('| --- | --- | --- | --- | --- |');
  for (const [k, v] of Object.entries(detail.base)) {
    p(`| ${k} | ${esc(v.cancelled && v.cancelled.f ? v.cancelled.f.rows.Status : '—')} | ${esc(v.bounced && v.bounced.f ? (v.bounced.f.rows['Bounce reason'] ? 'bounce reason + date' : 'MISSING') : '—')} | ${esc(v.refunded && v.refunded.f ? (v.refunded.f.cardTitles || []).filter((t) => /Refunds/.test(t)).join(',') : '—')} | ${esc(v.finalized && v.finalized.f ? (v.finalized.f.rows.State || 'NO STATE CELL') : '—')} |`);
  }
  p('');
}
if (dlg) {
  p('### 4.2 Dialog + status-variant deep pass (sweep-dialog-variants.mjs)');
  p('');
  p('| Viewport | Cancel panel rect | Bounce panel rect | Cancel tap | Problems (truncated) |');
  p('| --- | --- | --- | --- | --- |');
  for (const [k, v] of Object.entries(dlg.base)) {
    const cf = v.cancel && v.cancel.f ? v.cancel.f : null;
    const bf = v.bounce && v.bounce.f ? v.bounce.f : null;
    const tap = (v.problems || []).find((t) => /tap-failed/.test(t));
    p(`| ${k} | ${esc(cf ? JSON.stringify(cf.panelRect) : '—')} | ${esc(bf ? JSON.stringify(bf.panelRect) : '—')} | ${esc(tap ? 'FAILED (control off-canvas)' : 'ok')} | ${esc(((v.problems || []).join('; ') || '—').slice(0, 700))} |`);
  }
  p('');
}
if (forms) {
  p('## 5. Record-payment + edit forms — results per viewport');
  p('');
  p('| Viewport | /new picker | Picker results | Step 1 nav | Method listbox | Step 2 nav | State kept on back | Edit targets | Problems |');
  p('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const [k, v] of Object.entries(forms.base)) {
    const s1 = v.step1 && v.step1.f ? v.step1.f : {};
    const s2 = v.step2 && v.step2.f ? v.step2.f : {};
    const lb = v.methodOpen && v.methodOpen.listbox;
    p(`| ${k} | ${esc(v.newPage && v.newPage.f.picker ? 'present' : 'MISSING')} | ${esc((v.pickerResults && v.pickerResults.pickerOptions || []).length)} | ${esc(s1.stepNav ? s1.stepNav.ariaLabel : '—')} | ${esc(lb ? `${lb.options.length} opts ${JSON.stringify(lb.rect)}` : 'MISSING')} | ${esc(s2.stepNav ? s2.stepNav.ariaLabel : '—')} | ${esc(v.backToStep1 ? v.backToStep1.amount : '—')} | ${esc(v.edit && v.edit.f.targets.length)} | ${esc((v.problems || []).join('; ') || '—')} |`);
  }
  p('');
}
if (interact) {
  p('## 6. Interaction pass');
  p('');
  p('| Viewport | Typed search | Chip filter | Pager | List→detail→back | Bounce dialog | Wizard to Review | Problems |');
  p('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const [k, v] of Object.entries(interact.base)) {
    const s = v.searchType || {};
    const c = v.chipTap || {};
    const pg = v.pagination || {};
    const n = v.listToDetail || {};
    const d = v.detailBounce || {};
    const wz = v.wizardStep2ToReview || {};
    p(`| ${k} | ${esc(s.typed ? `"${s.typed}" → ${s.url}` : s.failed || '—')} | ${esc(c.cancelledUrl ? `CANCELLED ${c.cancelledSub}; BOUNCED ${c.bouncedSub}` : c.failed || '—')} | ${esc(pg.url || pg.failed || '—')} | ${esc(n.detailH1 ? `${n.detailH1} → back ${n.backH1}` : n.failed || '—')} | ${esc(d.dialogTitle ? `${d.dialogTitle} tapped=${d.tapped} confirmDisabled=${d.confirmDisabled}` : d.failed || '—')} | ${esc(wz.step4Nav ? `${wz.step4Nav} submitEnabled=${wz.submitEnabled} inView=${wz.submitInView}` : wz.failed || '—')} | ${esc((v.problems || []).join('; ') || '—')} |`);
  }
  p('');
  const probes = Object.entries(interact.base).map(([k, v]) => [k, v.probes]).filter(([, x]) => Array.isArray(x));
  if (probes.length) {
    p('### 6.1 Bad-parameter / missing-record probes');
    p('');
    p('| Viewport | Probe | HTTP | h1 | Not-found UI | Notes (URL / pagination) | Body (first 140 chars) |');
    p('| --- | --- | --- | --- | --- | --- | --- |');
    for (const [k, rows] of probes) for (const r of rows) p(`| ${k} | ${esc(r.name)} | ${esc(r.status)} | ${esc(r.h1)} | ${esc(r.notFoundUI ? 'yes' : 'no')} | ${esc((r.url || '') + ' ' + (r.pagination || ''))} | ${esc((r.text || '').slice(0, 140))} |`);
    p('');
  }
}
if (desktop) {
  p('## 7. Desktop regression');
  p('');
  p('| Viewport | List mode | Chips | Table width | Detail actions | Dialog | Wizard stepper | Edit targets | Problems |');
  p('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const [k, v] of Object.entries(desktop.base)) {
    const lay = v.list && v.list.f.layout ? v.list.f.layout : {};
    p(`| ${k} | ${esc(lay.table && lay.table.inFlow ? 'table (' + lay.table.rect.w + 'px) / cards hidden' : 'CARD LIST — regression')} | ${esc(v.list && v.list.f.chips.length)} | ${esc(lay.table && lay.table.rect.w)} | ${esc(v.detail ? (v.detail.f.actions || []).map((a) => a.text).join(' / ') : '—')} | ${esc(v.dialog && v.dialog.f ? JSON.stringify(v.dialog.f.panelRect) : '—')} | ${esc(v.wizard && v.wizard.f.stepNav ? v.wizard.f.stepNav.ariaLabel : '—')} | ${esc(v.edit && v.edit.f.targets.length)} | ${esc((v.problems || []).join('; ') || '—')} |`);
  }
  p('');
}
p('## 8. Runtime error ledger (JS / page errors / HTTP ≥ 400)');
p('');
p('| Sweep | Console errors | Page errors | HTTP ≥ 400 | Viewports |');
p('| --- | --- | --- | --- | --- |');
for (const [name, r] of [['list', list], ['detail', detail], ['dialog', dlg], ['forms', forms], ['interact', interact], ['desktop', desktop]]) {
  if (!r) continue;
  const t = led(r);
  p(`| ${name} | ${t.console} | ${t.page} | ${t.http} | ${Object.keys(r.base || {}).length} |`);
}
p('');
const anyLedger = [['list', list], ['detail', detail], ['dialog', dlg], ['forms', forms], ['interact', interact], ['desktop', desktop]].filter(([, r]) => r);
const httpRows = [];
for (const [name, r] of anyLedger) for (const l of r.ledgers || []) for (const b of l.bad || []) httpRows.push(`| ${name} | ${l.viewport} | ${esc(b)} |`);
p(`HTTP ≥ 400 occurrences: ${httpRows.length}`);
if (httpRows.length) {
  p('');
  p('| Sweep | Viewport | Request |');
  p('| --- | --- | --- |');
  p(httpRows.join('\n'));
}
p('');
const allProblems = [];
for (const [name, r] of anyLedger) for (const pr of r.problems || []) {
  let items = pr.problems || [];
  // When the tap itself was impossible (control outside the viewport) the
  // dialog was force-opened through JS, so the "focus restored to the opener"
  // assertion is not meaningful for that viewport — keep the tap failure only.
  if (items.some((t) => /open-tap-failed/.test(t))) items = items.filter((t) => !/focus-not-restored|focus-not-moved/.test(t));
  allProblems.push({ name, viewport: pr.viewport, items });
}
const flatProblems = allProblems.map((x) => `| ${x.name} | ${x.viewport} | ${esc(x.items.join('; '))} |`);
p(`Recorded problem entries: ${allProblems.length}`);
if (allProblems.length) {
  p('');
  p('| Sweep | Viewport | Problems |');
  p('| --- | --- | --- |');
  p(flatProblems.join('\n'));
}
p('');
const shotsDir = path.join(here, 'shots');
const shots = fs.existsSync(shotsDir) ? fs.readdirSync(shotsDir).sort() : [];
p(`## 9. Screenshot index (${shots.length} files in \`shots/\`)`);
p('');
p(shots.map((s) => `- \`${s}\``).join('\n'));
p('');
p('## 10. Findings');
p('');
p(findings);
p('');
fs.writeFileSync(path.join(here, 'REPORT.md'), L.join('\n'));
console.log(`REPORT.md written (${L.length} lines); shots=${shots.length}; problem entries=${allProblems.length}`);

