// Dev Charges BMR-tab sweep: /bmrs/[id]?tab=dev-charges table geometry,
// Add dialog + Edit dialog open/measure/close (no submits), touch reachability.
// READ-ONLY except opening dialogs; forms are never submitted.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { dcBmrTabFactsFn, dcFormDialogFactsFn } from './probe.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const HEADLESS = process.env.HEADLESS !== '0';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const BMR_FILE = path.join(OUT, '_bmr.json');
const browser = await chromium.launch({ headless: HEADLESS });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

// Resolve one BMR id that has dev charges (from the list page's first BMR link)
async function resolveBmr() {
  if (fs.existsSync(BMR_FILE)) return JSON.parse(fs.readFileSync(BMR_FILE, 'utf8')).bmrId;
  const ctx = await mobileCtx(browser, cookies, 390, 844);
  const page = await ctx.newPage();
  await page.goto(BASE + '/financial/dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2000);
  const href = await page.evaluate(() => {
    const a = [...document.querySelectorAll('main ul li a')].find((x) => /^\/bmrs\//.test(x.getAttribute('href') || ''));
    return a ? a.getAttribute('href') : null;
  });
  await ctx.close();
  if (!href) throw new Error('no BMR link on dev-charges list');
  const id = href.split('/bmrs/')[1].split('?')[0];
  fs.writeFileSync(BMR_FILE, JSON.stringify({ bmrId: id, href }));
  return id;
}
const BMR = await resolveBmr();
console.log('BMR=' + BMR);

const results = readJson('sweep-bmrtab-results.json', { stage: 'bmrtab', bmr: BMR, base: {}, problems: [], ledgers: [], generatedAt: null });
results.problems = results.problems || [];
results.ledgers = results.ledgers || [];
results.bmr = BMR;
const rerun = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerun.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerun.has(p.viewport));
results.ledgers = results.ledgers.filter((l) => !rerun.has(l.viewport));

let ran = 0;
for (let i = from; i < Math.min(to, ALL.length); i++) {
  const [w, h] = ALL[i];
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = { consoleErrs: [], pageErrs: [], bad: [] };
  page.on('console', (m) => { if (m.type() === 'error') led.consoleErrs.push(m.text().slice(0, 250)); });
  page.on('pageerror', (e) => led.pageErrs.push(String((e && e.message) || e).slice(0, 250)));
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.request().method()} ${r.url().slice(0, 150)}`); });
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', problems: [] };
  try {
    await page.goto(BASE + `/bmrs/${BMR}?tab=dev-charges`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2200);
    rec.tab = { facts: await page.evaluate(dcBmrTabFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!rec.tab.facts.devTable && !rec.tab.facts.emptyState) rec.problems.push('bmrtab:no-table-no-empty');
    if (rec.tab.m.docOverflow > 1) rec.problems.push(`bmrtab:doc-overflow:${rec.tab.m.docOverflow}`);
    if (rec.tab.m.siteOverflow.length) rec.problems.push(`bmrtab:site-overflow:${JSON.stringify(rec.tab.m.siteOverflow.slice(0, 2))}`);
    if (rec.tab.m.offscreenControls.length) rec.problems.push(`bmrtab:offscreen:${JSON.stringify(rec.tab.m.offscreenControls.slice(0, 3))}`);
    rec.tab.shot = await shot(page, `bmrtab-base-${key}.png`, false);

    // Add dialog (if operator caps allow)
    const addVisible = rec.tab.facts.addBtn && rec.tab.facts.addBtn.visible;
    if (addVisible) {
      await page.locator('main button').filter({ hasText: /Add/ }).first().click({ timeout: 10000 });
      await page.waitForTimeout(1200);
      const add = await page.evaluate((fnSrc) => fnSrc, null).catch(() => null);
      rec.add = await page.evaluate(dcFormDialogFactsFn, 'Add development charge');
      if (!rec.add.open) rec.problems.push('add:not-open');
      else {
        if (!rec.add.inViewportH) rec.problems.push(`add:h-outside:${JSON.stringify(rec.add.panelRect)}`);
        if (rec.add.panelOutsideV) rec.problems.push(`add:v-outside:${JSON.stringify(rec.add.panelRect)}`);
        if (rec.add.overflowX > 1) rec.problems.push(`add:h-overflow:${rec.add.overflowX}`);
        if (rec.add.bodyOverflow !== 'hidden') rec.problems.push(`add:no-body-lock:${rec.add.bodyOverflow}`);
        const footerOut = (rec.add.footerBtns || []).filter((b) => b.rect.r > w + 1 || b.rect.l < -1);
        if (footerOut.length) rec.problems.push(`add:footer-outside:${JSON.stringify(footerOut.slice(0, 2))}`);
        if (!rec.add.closeBtn) rec.problems.push('add:no-close-btn');
      }
      rec.add.shot = await shot(page, `bmrtab-add-${key}.png`, false);
      // swipe inside add body, then Escape (never submit)
      await page.evaluate(() => {
        const d = [...document.querySelectorAll('[role="dialog"]')].find((x) => /Add development charge/.test((x.querySelector('h3') || {}).textContent || ''));
        const b = d ? d.querySelector('.overflow-y-auto') : null;
        if (b) { b.scrollTop = b.scrollHeight; }
      });
      await page.waitForTimeout(300);
      rec.addBottom = await page.evaluate(dcFormDialogFactsFn, 'Add development charge');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(600);
      const afterAdd = await page.evaluate(() => ({ open: [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getAttribute('data-state') === 'open').length, bodyOverflow: document.body.style.overflow }));
      rec.addClose = afterAdd;
      if (afterAdd.open !== 0) rec.problems.push(`add:still-open:${afterAdd.open}`);
      if (afterAdd.bodyOverflow === 'hidden') rec.problems.push('add:body-lock-not-released');
    } else {
      rec.add = { skipped: 'no-add-button (caps or BMR state?)' };
    }

    // Edit dialog (first Edit button, if present)
    const editCount = rec.tab.facts.editBtns || 0;
    if (editCount > 0) {
      await page.locator('main button').filter({ hasText: /^Edit$/ }).first().click({ timeout: 10000 });
      await page.waitForTimeout(1200);
      rec.edit = await page.evaluate(dcFormDialogFactsFn, 'Edit development charge');
      if (!rec.edit.open) rec.problems.push('edit:not-open');
      else {
        if (!rec.edit.inViewportH) rec.problems.push(`edit:h-outside:${JSON.stringify(rec.edit.panelRect)}`);
        if (rec.edit.panelOutsideV) rec.problems.push(`edit:v-outside:${JSON.stringify(rec.edit.panelRect)}`);
        if (rec.edit.overflowX > 1) rec.problems.push(`edit:h-overflow:${rec.edit.overflowX}`);
        if (rec.edit.bodyOverflow !== 'hidden') rec.problems.push(`edit:no-body-lock:${rec.edit.bodyOverflow}`);
        const footerOut = (rec.edit.footerBtns || []).filter((b) => b.rect.r > w + 1 || b.rect.l < -1);
        if (footerOut.length) rec.problems.push(`edit:footer-outside:${JSON.stringify(footerOut.slice(0, 2))}`);
      }
      rec.edit.shot = await shot(page, `bmrtab-edit-${key}.png`, false);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(600);
      const afterEdit = await page.evaluate(() => ({ open: [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getAttribute('data-state') === 'open').length, bodyOverflow: document.body.style.overflow }));
      rec.editClose = afterEdit;
      if (afterEdit.open !== 0) rec.problems.push(`edit:still-open:${afterEdit.open}`);
      if (afterEdit.bodyOverflow === 'hidden') rec.problems.push('edit:body-lock-not-released');
    } else {
      rec.edit = { skipped: 'no-edit-buttons (all CANCELLED or no caps?)' };
    }

    const ign = led.consoleErrs.filter((t) => !/React DevTools|HMR/i.test(t));
    rec.ledger = { ce: led.consoleErrs.length, pe: led.pageErrs.length, bad: led.bad.slice(0, 8) };
    if (ign.length) rec.problems.push(`ledger:console:${ign.slice(0, 2).join(' | ').slice(0, 200)}`);
    if (led.pageErrs.length) rec.problems.push(`ledger:pageerror:${led.pageErrs.slice(0, 2).join(' | ').slice(0, 200)}`);
    const unexp = led.bad.filter((u) => !/favicon\.ico/.test(u));
    if (unexp.length) rec.problems.push(`ledger:http:${unexp.slice(0, 3).join(' | ').slice(0, 260)}`);
  } catch (e) { rec.problems.push('error:' + String(e).split('\n')[0].slice(0, 220)); }
  await ctx.close();
  results.base[key] = rec;
  results.ledgers.push({ viewport: key, ce: rec.ledger ? rec.ledger.ce : -1, pe: rec.ledger ? rec.ledger.pe : -1, bad: (rec.ledger && rec.ledger.bad) || [] });
  if (rec.problems.length) results.problems.push({ viewport: key, orientation: rec.orientation, problems: rec.problems });
  ran++;
  results.generatedAt = new Date().toISOString();
  writeJson('sweep-bmrtab-results.json', results);
}
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length, bmr: BMR }));
await browser.close();
