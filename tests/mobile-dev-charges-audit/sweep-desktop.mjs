// Dev Charges desktop control sweep (4 viewports): list, filters, dialog, empty/edge.
// READ-ONLY.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, DESKTOP, login, desktopCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { dcListFactsFn, dcDialogFactsFn } from './probe.mjs';

const HEADLESS = process.env.HEADLESS !== '0';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: HEADLESS });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-desktop-results.json', { stage: 'desktop', base: {}, problems: [], ledgers: [], generatedAt: null });
results.problems = results.problems || [];
results.ledgers = results.ledgers || [];

let ran = 0;
for (const [w, h] of DESKTOP) {
  const key = `${w}x${h}`;
  const ctx = await desktopCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = { consoleErrs: [], pageErrs: [], bad: [] };
  page.on('console', (m) => { if (m.type() === 'error') led.consoleErrs.push(m.text().slice(0, 250)); });
  page.on('pageerror', (e) => led.pageErrs.push(String((e && e.message) || e).slice(0, 250)));
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.request().method()} ${r.url().slice(0, 150)}`); });
  const rec = { viewport: key, orientation: 'desktop', problems: [] };
  try {
    await page.goto(BASE + '/financial/dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Development Charges');
    await page.waitForTimeout(600);
    rec.base = { facts: await page.evaluate(dcListFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!/^Development Charges/.test(rec.base.facts.h1 || '')) rec.problems.push('list:bad-h1');
    if (!rec.base.facts.desktopTable.visible) rec.problems.push(`desktop:table-not-visible:cols=${rec.base.facts.desktopTable.cols}`);
    if (rec.base.facts.cards !== 0) {
      const visCards = await page.evaluate(() => [...document.querySelectorAll('main ul li')].filter((li) => { const s = getComputedStyle(li); if (s.display === 'none') return false; const r = li.getBoundingClientRect(); return r.width > 1 && r.height > 1; }).length);
      if (visCards !== 0) rec.problems.push(`desktop:cards-visible:${visCards}`);
    }
    if (rec.base.m.docOverflow > 1) rec.problems.push(`list:doc-overflow:${rec.base.m.docOverflow}`);
    rec.base.shot = await shot(page, `desktop-list-${key}.png`, false);

    const rowBtn = page.locator('main table tbody button').first();
    if (await rowBtn.isVisible().catch(() => false)) {
      await rowBtn.click({ timeout: 10000 });
      await page.waitForTimeout(1800);
      rec.dialog = { f: await page.evaluate(dcDialogFactsFn) };
      if (!rec.dialog.f.open) rec.problems.push('dialog:not-open');
      else {
        if (!rec.dialog.f.inViewportH) rec.problems.push(`dialog:h-outside:${JSON.stringify(rec.dialog.f.panelRect)}`);
        if (rec.dialog.f.panelOutsideV) rec.problems.push(`dialog:v-outside:${JSON.stringify(rec.dialog.f.panelRect)}`);
      }
      rec.dialog.shot = await shot(page, `desktop-dialog-${key}.png`, false);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    } else rec.dialog = { skipped: 'no-row-btn' };

    await page.goto(BASE + '/financial/dev-charges?q=zzz-no-such-charge-999', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Development Charges');
    rec.miss = { facts: await page.evaluate(dcListFactsFn) };
    if (!rec.miss.facts.emptyState) rec.problems.push('desktop:empty-missing');

    await page.goto(BASE + '/financial/dev-charges?page=999999', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1500);
    rec.edgeHuge = { url: page.url(), h1: await page.evaluate(() => (document.querySelector('main h1') || {}).textContent || null) };
    if (!rec.edgeHuge.h1) rec.problems.push('desktop:edge-huge-no-h1 (blank/error boundary)');

    await page.goto(BASE + '/financial/dev-charges?status=BOGUS', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1200);
    rec.edgeStatus = { url: page.url(), h1: await page.evaluate(() => (document.querySelector('main h1') || {}).textContent || null) };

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
  writeJson('sweep-desktop-results.json', results);
}
console.log(JSON.stringify({ ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();
