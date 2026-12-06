// Forms sweep: BMR picker (/new), record wizard step 1 + method dropdown,
// allocation gating, and the edit form across the viewport matrix.
// READ-ONLY: fields are typed into, dropdowns opened, steps walked with
// Previous/Continue — the submit button is never pressed.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { payFormFactsFn } from './probe.mjs';
import { PAY_EDIT, PAY_CLOSED_BMR, BMR_ACTIVE } from './lib.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-forms-results.json', { stage: 'forms', base: {}, problems: [], ledgers: [] });
results.problems = results.problems || [];
results.ledgers = results.ledgers || [];
const rerun = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerun.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerun.has(p.viewport));
results.ledgers = results.ledgers.filter((l) => !rerun.has(l.viewport));

function geoProbs(rec, name) {
  const p = []; const m = rec.m;
  if (m.docOverflow > 1) p.push(`${name}:doc-overflow:${m.docOverflow}`);
  if (m.siteOverflow.length) p.push(`${name}:site-overflow:${JSON.stringify(m.siteOverflow.slice(0, 2))}`);
  if (m.offscreenControls.length) p.push(`${name}:offscreen:${JSON.stringify(m.offscreenControls.slice(0, 3))}`);
  if (m.clippedControls.length) p.push(`${name}:clipped:${JSON.stringify(m.clippedControls.slice(0, 2))}`);
  if (m.clippedText.length) p.push(`${name}:clipped-text:${JSON.stringify(m.clippedText.slice(0, 2))}`);
  if (m.h1UnderHeader) p.push(`${name}:h1-under-header`);
  return p;
}
const ledgerFor = (page) => {
  const led = { consoleErrs: [], pageErrs: [], bad: [] };
  page.on('console', (m) => { if (m.type() === 'error') led.consoleErrs.push(m.text().slice(0, 250)); });
  page.on('pageerror', (e) => led.pageErrs.push(String((e && e.message) || e).slice(0, 250)));
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.url().slice(0, 150)}`); });
  return led;
};
const btnByText = (page, re) => page.locator('main button').filter({ hasText: re }).first();
const helper = (f, re) => (f.controls || []).filter((c) => re.test(c.text) || re.test(c.ariaLabel || '') || re.test(c.placeholder || ''));


let ran = 0;
for (let i = from; i < Math.min(to, ALL.length); i++) {
  const [w, h] = ALL[i];
  const key = `${w}x${h}`;
  fs.appendFileSync(path.join(OUT, 'progress.log'), `${new Date().toISOString()} forms START ${key}\n`);
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = ledgerFor(page);
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', problems: [] };
  const go = async (url, expect) => {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, expect);
    await page.waitForTimeout(400);
  };
  const fillByLabel = (labelRe, value) => page.evaluate(({ labelRe, value }) => {
    const re = new RegExp(labelRe);
    const lab = [...document.querySelectorAll('main label')].find((l) => re.test(l.textContent || ''));
    if (!lab) return 'no-label';
    const id = lab.getAttribute('for');
    let input = id ? document.getElementById(id) : null;
    if (!input) { const wrap = lab.closest('div'); input = wrap ? wrap.querySelector('input, textarea') : null; }
    if (!input) return 'no-input';
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  }, { labelRe, value });

  try { // outer per-viewport guard: one viewport must never kill the sweep
  try {
    // 1. /new without ?bmr → picker only.
    await go('/financial/payments/new', 'Record Payment');
    rec.newPage = { f: await page.evaluate(payFormFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!/Record Payment/.test(rec.newPage.f.h1 || '')) rec.problems.push(`new:h1=${rec.newPage.f.h1}`);
    if (!rec.newPage.f.picker) rec.problems.push('new:picker-missing');
    if (rec.newPage.f.stepNav) rec.problems.push('new:wizard-mounted-without-bmr');
    if (rec.newPage.f.notFound) rec.problems.push('new:404');
    for (const p of geoProbs(rec.newPage, 'new')) rec.problems.push(p);
    rec.newPage.shot = await shot(page, `forms-new-${key}.png`, false);

    const pickerInput = page.getByPlaceholder(/BMR number or customer name/).first();
    await pickerInput.click({ timeout: 8000 });
    await pickerInput.type('100', { delay: 25 });
    await page.getByRole('button', { name: 'Find' }).first().click({ timeout: 8000 });
    await page.waitForFunction(() => document.querySelectorAll('main ul li button').length > 0, null, { timeout: 25000 });
    await page.waitForTimeout(250);
    rec.pickerResults = await page.evaluate(payFormFactsFn);
    const opts = rec.pickerResults.pickerOptions;
    if (!opts.length) rec.problems.push('new:no-picker-results');
    // In-flow results below the fold are reachable by page scroll (seen at
    // 568x320); only options scrolled above the viewport are unreachable.
    for (const o of opts) if (o.rect.t < -1) rec.problems.push(`new:picker-option-off-vp:${o.text}`);
    rec.pickerResults.shot = await shot(page, `forms-picker-results-${key}.png`, false);
  } catch (e) { rec.problems.push('error-new:' + String(e).split('\n')[0].slice(0, 180)); }

  try {
    // 2. Wizard step 1 + method dropdown + step 2 gating.
    await go(`/financial/payments/new?bmr=${BMR_ACTIVE}`, 'Record Payment');
    const s1 = await page.evaluate(payFormFactsFn);
    rec.step1 = { f: s1, m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    const nav = s1.stepNav ? s1.stepNav.ariaLabel : null;
    // Landscape >=640px hides the disclosure trigger (0x0) and shows the flex
    // <ol> instead; the step heading carries the same text — accept either.
    if (!/Step 1 of 4: Payment information/.test(nav || '') && !/Step 1 of 4: Payment information/.test(s1.stepHeading || '')) rec.problems.push(`w1:stepnav=${nav}`);
    const cont = s1.controls.find((c) => /^Continue$/.test(c.text));
    if (!cont || !cont.disabled) rec.problems.push(`w1:continue=${cont ? cont.disabled : 'missing'}`);
    if (!s1.summaryText) rec.problems.push('w1:no-summary');
    if (s1.notFound) rec.problems.push('w1:404');
    for (const p of geoProbs(rec.step1, 'w1')) rec.problems.push(p);
    rec.step1.shot = await shot(page, `forms-w1-${key}.png`, false);

    const fill = await fillByLabel('Amount', '5000');
    if (fill !== 'ok') rec.problems.push(`w1:amount-fill=${fill}`);
    await page.waitForTimeout(250);
    const trigger = page.locator('main button[aria-label="Method"]').first();
    const triggerBox = await trigger.boundingBox();
    await trigger.click({ timeout: 8000 });
    await page.waitForTimeout(320);
    const openFacts = await page.evaluate(payFormFactsFn);
    rec.methodOpen = { listbox: openFacts.listbox, trigger: triggerBox };
    if (!openFacts.listbox) rec.problems.push('method:listbox-missing');
    else {
      if (openFacts.listbox.options.length !== 4) rec.problems.push(`method:options=${openFacts.listbox.options.length}`);
      if (!openFacts.listbox.inView) rec.problems.push(`method:listbox-outside-vp:${JSON.stringify(openFacts.listbox.rect)}`);
      // Options are clipped and scrolled inside the popup (maxHeight +
      // overflow-y auto, see record-wizard.tsx) — per-option geometry is only
      // meaningful when the popup itself cannot scroll.
      if (!(openFacts.listbox.scrollH > openFacts.listbox.clientH + 1)) {
        for (const o of openFacts.listbox.options) if (o.rect.t < -1 || o.rect.b > h + 1) rec.problems.push(`method:option-off-vp:${o.text}:${JSON.stringify(o.rect)}`);
      }
    }
    rec.methodOpen.shot = await shot(page, `forms-method-open-${key}.png`, false);
    await page.locator('[role="listbox"] li, [role="listbox"] [role="option"]').filter({ hasText: /^Cheque$/ }).first().click({ timeout: 8000 });
    await page.waitForTimeout(320);
    const s1b = await page.evaluate(payFormFactsFn);
    rec.methodCheque = { labels: s1b.labels.map((l) => l.text), continueDisabled: (s1b.controls.find((c) => /^Continue$/.test(c.text)) || {}).disabled };
    if (s1b.labels.some((l) => /Cheque number/.test(l.text))) rec.problems.push('method:cheque-fields-unexpected-on-step1');
    await page.getByRole('button', { name: 'Continue' }).first().click({ timeout: 8000 });
    await page.waitForTimeout(450);
    const s2 = await page.evaluate(payFormFactsFn);
    rec.step2 = { f: s2, m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    const nav2 = s2.stepNav ? s2.stepNav.ariaLabel : null;
    // Cheque method details render on step 2 ("Method details") by design
    // (record-wizard.tsx: step === 1 branch).
    if (!s2.labels.some((l) => /Cheque number/.test(l.text))) rec.problems.push('w2:cheque-fields-missing');

    const cont2 = s2.controls.find((c) => /^Continue$/.test(c.text));
    if (cont2 && !cont2.disabled) rec.problems.push('w2:continue-enabled-empty');
    for (const p of geoProbs(rec.step2, 'w2')) rec.problems.push(p);
    rec.step2.shot = await shot(page, `forms-w2-${key}.png`, false);
    await page.getByRole('button', { name: 'Previous' }).first().click({ timeout: 8000 });
    await page.waitForTimeout(400);
    const back = await page.evaluate(payFormFactsFn);
    rec.backToStep1 = { nav: back.stepNav ? back.stepNav.ariaLabel : null, heading: back.stepHeading, amount: (back.controls.find((c) => c.type === 'number') || {}).value };
    if (!/Step 1 of 4/.test(rec.backToStep1.nav || '') && !/Step 1 of 4/.test(rec.backToStep1.heading || '')) rec.problems.push(`w1:back-nav=${rec.backToStep1.nav}`);
    if (rec.backToStep1.amount !== '5000') rec.problems.push(`w1:state-lost-on-back:${rec.backToStep1.amount}`);
    if (!/Step 2 of 4: Method details/.test(nav2 || '') && !/Step 2 of 4: Method details/.test(s2.stepHeading || '')) rec.problems.push(`w2:stepnav=${nav2}`);
  } catch (e) { rec.problems.push('error-wizard:' + String(e).split('\n')[0].slice(0, 180)); }

  try {
    // 3. Edit form for an ACTIVE payment on an ACTIVE BMR.
    await go(`/financial/payments/${PAY_EDIT}/edit`, 'Edit Payment');
    const e1 = await page.evaluate(payFormFactsFn);
    rec.edit = { f: e1, m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!/Edit Payment/.test(e1.h1 || '')) rec.problems.push(`edit:h1=${e1.h1}`);
    if (e1.notFound) rec.problems.push('edit:404');
    if (!e1.controls.some((c) => /Save Changes/.test(c.text))) rec.problems.push('edit:no-save');
    if (!e1.controls.some((c) => /^Cancel$/.test(c.text))) rec.problems.push('edit:no-cancel');
    if (!e1.targets.length) rec.problems.push('edit:no-targets');
    const offTargets = e1.targets.filter((t) => t.rect.l < -1 || t.rect.r > w + 1);
    if (offTargets.length) rec.problems.push(`edit:target-offscreen:${JSON.stringify(offTargets.slice(0, 2))}`);
    for (const p of geoProbs(rec.edit, 'edit')) rec.problems.push(p);
    rec.edit.shot = await shot(page, `forms-edit-${key}.png`, false);
    const etrigger = page.locator('main button[aria-label="Method"]').first();
    await etrigger.click({ timeout: 8000 });
    await page.waitForTimeout(320);
    const eFacts2 = await page.evaluate(payFormFactsFn);
    rec.editListbox = eFacts2.listbox;
    if (!eFacts2.listbox) rec.problems.push('edit:listbox-missing');
    else {
      if (!eFacts2.listbox.inView) rec.problems.push(`edit:listbox-outside-vp:${JSON.stringify(eFacts2.listbox.rect)}`);
      if (!(eFacts2.listbox.scrollH > eFacts2.listbox.clientH + 1)) {
        for (const o of eFacts2.listbox.options) if (o.rect.t < -1 || o.rect.b > h + 1) rec.problems.push(`edit:option-off-vp:${o.text}`);
      }
    }
    rec.editListboxShot = await shot(page, `forms-edit-listbox-${key}.png`, false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  } catch (e) { rec.problems.push('error-edit:' + String(e).split('\n')[0].slice(0, 180)); }



  try {
    // 4. Edit route for a payment whose BMR is closed → locked copy, no form.
    await go(`/financial/payments/${PAY_CLOSED_BMR}/edit`, 'Edit Payment');
    const l = await page.evaluate(payFormFactsFn);
    rec.lockedEdit = { f: l, m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!/Edit Payment/.test(l.h1 || '')) rec.problems.push(`locked:h1=${l.h1}`);
    // The lock copy is a plain <p> that payFormFactsFn does not capture —
    // read main.innerText so the assertion tests the live copy.
    const lockedCopy = await page.evaluate(() => (document.querySelector('main') || document.body).innerText.replace(/\s+/g, ' ').slice(0, 2500));
    rec.lockedEdit.copy = (lockedCopy.match(/This payment cannot be edited[^.]*\.|Financial records of a [A-Za-z]+ BMR are frozen\.|Settlement payment[^.]*\./) || [null])[0];
    if (!/cannot be edited because its BMR is Cancelled/.test(lockedCopy)) rec.problems.push('locked:copy-missing');
    if (l.controls.some((c) => /Save Changes/.test(c.text))) rec.problems.push('locked:form-still-rendered');
    if (!l.controls.some((c) => /Back to payment/.test(c.text))) rec.problems.push('locked:no-back-link');
    for (const p of geoProbs(rec.lockedEdit, 'locked')) rec.problems.push(p);
    rec.lockedEdit.shot = await shot(page, `forms-edit-locked-${key}.png`, false);
  } catch (e) { rec.problems.push('error-locked:' + String(e).split('\n')[0].slice(0, 180)); }
  } catch (e) { rec.problems.push('error-viewport:' + String(e).split('\n')[0].slice(0, 200)); }

  await ctx.close().catch(() => {});
  results.base[key] = rec;
  results.ledgers.push({ viewport: key, ce: led.consoleErrs.length, pe: led.pageErrs.length, bad: led.bad.slice(0, 8) });
  const ign = led.consoleErrs.filter((t) => !/React DevTools|HMR/i.test(t));
  if (ign.length) rec.problems.push(`ledger:console:${ign.slice(0, 2).join(' | ').slice(0, 220)}`);
  if (led.pageErrs.length) rec.problems.push(`ledger:pageerror:${led.pageErrs.slice(0, 2).join(' | ').slice(0, 220)}`);
  const unexp = led.bad.filter((u) => !/favicon\.ico/.test(u));
  if (unexp.length) rec.problems.push(`ledger:http:${unexp.slice(0, 3).join(' | ').slice(0, 250)}`);
  if (rec.problems.length) results.problems.push({ viewport: key, orientation: rec.orientation, problems: rec.problems });
  results.generatedAt = new Date().toISOString();
  writeJson('sweep-forms-results.json', results); // incremental: a crash keeps completed viewports
  fs.appendFileSync(path.join(OUT, 'progress.log'), `${new Date().toISOString()} forms END ${key} problems=${rec.problems.length} ${rec.problems.slice(0, 3).join(' | ').slice(0, 200)}\n`);
  ran++;
}
results.generatedAt = new Date().toISOString();
writeJson('sweep-forms-results.json', results);
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();
