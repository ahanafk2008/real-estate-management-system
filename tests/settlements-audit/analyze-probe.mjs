// Summarize probe-mobile-ui.json for the audit.
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'e:\\real-estate-management-system\\tests\\settlements-audit';
const j = JSON.parse(fs.readFileSync(path.join(OUT, 'probe-mobile-ui.json'), 'utf8'));

const rightEsc = (a) => (a?.escaped || []).filter((e) => e.rightOver > 0);
const errs = (e) => (e ? [...(e.console || []), ...(e.page || [])] : []);

console.log('=== LIST ===');
for (const e of j.list) {
  const re = rightEsc(e.active);
  const reC = rightEsc(e.cancelled);
  const reL = rightEsc(e.longQuery);
  console.log(`${e.w}: act(doc=${e.active.docOverflow},cards=${e.active.cards.items},tbl=${e.active.tableVisible},R-esc=${re.length}) ` +
    `canc(doc=${e.cancelled.docOverflow},cards=${e.cancelled.cards.items},R-esc=${reC.length}) ` +
    `long(doc=${e.longQuery.docOverflow},R-esc=${reL.length},empty=${JSON.stringify((e.longQuery.emptyText || '').slice(0, 70))})`);
  console.log(`   dropdown: ${JSON.stringify(e.dropdown)}`);
  console.log(`   touch act: details=${JSON.stringify(e.active.touch.details)} title=${JSON.stringify(e.active.touch.cardTitle)} new=${JSON.stringify(e.active.touch.newSettlement)} status=${JSON.stringify(e.active.touch.statusTrigger)}`);
  console.log(`   touch canc: details=${JSON.stringify(e.cancelled.touch.details)} title=${JSON.stringify(e.cancelled.touch.cardTitle)}`);
  console.log(`   rowsAct=${JSON.stringify(e.active.rowText[0])}`);
  if (re.length || reC.length || reL.length) console.log(`   RIGHT-ESC act=${JSON.stringify(re)} canc=${JSON.stringify(reC)} long=${JSON.stringify(reL)}`);
  const er = errs(e.errors);
  if (er.length) console.log(`   ERRORS: ${JSON.stringify(er)}`);
}

console.log('\n=== DETAIL ===');
for (const e of j.detail) {
  const re = rightEsc(e);
  console.log(`${e.kind} ${e.w} (http ${e.status}): doc=${e.docOverflow} R-esc=${re.length} ddEsc=${JSON.stringify(e.ddEscapes)} wrappers=${JSON.stringify(e.wrappers)} refundsTable=${e.refundTablePresent} allocRows=${e.allocRows}`);
  console.log(`   touch: viewBmr=${JSON.stringify(e.touch.viewBmr)} pdf=${JSON.stringify(e.touch.pdf)} tableHeaders=${JSON.stringify(e.tableHeaders)}`);
  if (e.longTexts?.length) console.log(`   longTexts=${JSON.stringify(e.longTexts)}`);
  if (re.length) console.log(`   RIGHT-ESC=${JSON.stringify(re)}`);
  const er = errs(e.errors);
  if (er.length) console.log(`   ERRORS: ${JSON.stringify(er)}`);
}

console.log('\n=== CREATE ===');
for (const f of j.create) {
  console.log(`--- ${f.w} --- fatal=${f.fatal || 'none'}`);
  if (f.picker) console.log(`  picker: doc=${f.picker.docOverflow} R-esc=${rightEsc(f.picker).length} touch=${JSON.stringify(f.picker.touch)}`);
  console.log(`  results=${JSON.stringify(f.results)}`);
  if (f.form) console.log(`  form: doc=${f.form.docOverflow} R-esc=${rightEsc(f.form).length}`);
  console.log(`  methodDd=${JSON.stringify(f.methodDd)}`);
  console.log(`  methodAfterSelect=${JSON.stringify(f.methodAfterSelect)}`);
  console.log(`  validation=${JSON.stringify(f.validation)}`);
  console.log(`  dialog=${JSON.stringify(f.dialog)}`);
  const er = errs(f.errors);
  if (er.length) console.log(`  ERRORS: ${JSON.stringify(er)}`);
}

console.log('\n=== STAFF ===');
const s = j.staff;
console.log(`seesNewSettlement=${s.seesNewSettlement} detailHasAdminHistory=${s.detailHasAdminHistory} fatal=${s.fatal || 'none'}`);
console.log(`list: doc=${s.list?.docOverflow} cards=${s.list?.cards?.items} touch=${JSON.stringify(s.list?.touch)}`);
console.log(`errors=${JSON.stringify(errs(s.errors))}`);
console.log(`ids=${JSON.stringify(j.ids)}`);
