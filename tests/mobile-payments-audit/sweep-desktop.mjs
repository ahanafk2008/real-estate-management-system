// Desktop regression sweep at 4 widths: payments list (table mode), detail
// (+ dialog), record wizard step 1 and the edit form. READ-ONLY.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, DESKTOP, login, desktopCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { payListFactsFn, payDetailFactsFn, payDialogFactsFn, payFormFactsFn } from './probe.mjs';
import { PAY_ACTIVE, PAY_EDIT, BMR_ACTIVE } from './lib.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-desktop-results.json', { stage: 'desktop', base: {}, problems: [], ledgers: [] });
results.problems = []; results.ledgers = [];
let ran = 0;
for (const [w, h] of DESKTOP) {
  const key = `${w}x${h}`;
  const ctx = await desktopCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = { consoleErrs: [], pageErrs: [], bad: [] };
  page.on('console', (m) => { if (m.type() === 'error') led.consoleErrs.push(m.text().slice(0, 250)); });
  page.on('pageerror', (e) => led.pageErrs.push(String((e && e.message) || e).slice(0, 250)));
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.url().slice(0, 140)}`); });
  const rec = { viewport: key, problems: [] };
  const go = async (url, expect) => {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, expect);
    await page.waitForTimeout(350);
  };
  try {
    await go('/financial/payments', 'Payments');
    rec.list = { f: await page.evaluate(payListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    const L = rec.list.f.layout || {};
    if (!L.table || !L.table.inFlow) rec.problems.push(`desktop:table-not-shown:${JSON.stringify(L.table)}`);
    if (L.list && L.list.inFlow) rec.problems.push('desktop:card-list-still-shown');
    if (!L.table || L.table.rect.w < w * 0.5) rec.problems.push(`desktop:table-narrow:${L.table && L.table.rect.w}`);
    if (rec.list.f.chips.length !== 4) rec.problems.push(`desktop:chips=${rec.list.f.chips.length}`);
    if (rec.list.m.docOverflow > 1) rec.problems.push(`desktop:list-overflow:${rec.list.m.docOverflow}`);
    if (rec.list.m.offscreenControls.length) rec.problems.push(`desktop:list-offscreen:${JSON.stringify(rec.list.m.offscreenControls.slice(0, 2))}`);
    rec.list.shot = await shot(page, `desktop-list-${key}.png`, false);
  } catch (e) { rec.problems.push('error-list:' + String(e).split('\n')[0].slice(0, 160)); }

  try {
    await go(`/financial/payments/${PAY_ACTIVE}`, null);
    rec.detail = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (rec.detail.f.notFound) rec.problems.push('desktop:detail-404');
    const cancelAct = rec.detail.f.actions.find((a) => /Cancel payment/.test(a.text));
    if (!cancelAct) rec.problems.push('desktop:no-cancel-action');
    else if (cancelAct.rect.r > w + 1) rec.problems.push(`desktop:cancel-offscreen:${JSON.stringify(cancelAct.rect)}`);
    if (rec.detail.m.docOverflow > 1) rec.problems.push(`desktop:detail-overflow:${rec.detail.m.docOverflow}`);
    rec.detail.shot = await shot(page, `desktop-detail-${key}.png`, false);
    await page.getByRole('button', { name: 'Cancel payment' }).first().click({ timeout: 8000 });
    await page.waitForSelector('[role="dialog"][data-state="open"]', { timeout: 8000 });
    await page.waitForTimeout(250);
    rec.dialog = { f: await page.evaluate(payDialogFactsFn) };
    if (rec.dialog.f.panelRect.t < -1 || rec.dialog.f.panelRect.b > h + 1) rec.problems.push(`desktop:dialog-outside-vp:${JSON.stringify(rec.dialog.f.panelRect)}`);
    rec.dialog.shot = await shot(page, `desktop-dialog-${key}.png`, false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
  } catch (e) { rec.problems.push('error-detail:' + String(e).split('\n')[0].slice(0, 160)); }


  try {
    await go(`/financial/payments/new?bmr=${BMR_ACTIVE}`, 'Record Payment');
    rec.wizard = { f: await page.evaluate(payFormFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (rec.wizard.f.stepNav && rec.wizard.f.stepNav.expanded === 'false') rec.problems.push('desktop:stepper-collapsed');
    if (!rec.wizard.f.stepList) rec.problems.push('desktop:stepper-wide-list-missing');
    if (rec.wizard.m.docOverflow > 1) rec.problems.push(`desktop:wizard-overflow:${rec.wizard.m.docOverflow}`);
    rec.wizard.shot = await shot(page, `desktop-wizard-${key}.png`, false);
  } catch (e) { rec.problems.push('error-wizard:' + String(e).split('\n')[0].slice(0, 160)); }

  try {
    await go(`/financial/payments/${PAY_EDIT}/edit`, 'Edit Payment');
    rec.edit = { f: await page.evaluate(payFormFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (rec.edit.m.docOverflow > 1) rec.problems.push(`desktop:edit-overflow:${rec.edit.m.docOverflow}`);
    if (!rec.edit.f.targets.length) rec.problems.push('desktop:edit-no-targets');
    if (!rec.edit.f.controls.some((c) => /Save Changes/.test(c.text))) rec.problems.push('desktop:edit-no-save');
    rec.edit.shot = await shot(page, `desktop-edit-${key}.png`, false);
  } catch (e) { rec.problems.push('error-edit:' + String(e).split('\n')[0].slice(0, 160)); }

  await ctx.close();
  results.base[key] = rec;
  results.ledgers.push({ viewport: key, ce: led.consoleErrs.length, pe: led.pageErrs.length, bad: led.bad.slice(0, 8) });
  const ign = led.consoleErrs.filter((t) => !/React DevTools|HMR/i.test(t));
  if (ign.length) rec.problems.push(`ledger:console:${ign.slice(0, 2).join(' | ').slice(0, 200)}`);
  if (led.pageErrs.length) rec.problems.push(`ledger:pageerror:${led.pageErrs.slice(0, 2).join(' | ').slice(0, 200)}`);
  const unexp = led.bad.filter((u) => !/favicon\.ico/.test(u));
  if (unexp.length) rec.problems.push(`ledger:http:${unexp.slice(0, 3).join(' | ').slice(0, 240)}`);
  if (rec.problems.length) results.problems.push({ viewport: key, problems: rec.problems });
  ran++;
}
results.generatedAt = new Date().toISOString();
writeJson('sweep-desktop-results.json', results);
console.log(JSON.stringify({ ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();
