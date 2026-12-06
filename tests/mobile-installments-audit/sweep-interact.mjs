// Installments interaction sweep (read-only): search typing, chip taps,
// pagination tap, BMR link navigation + back, Record Payment sheet open/close.
// Nothing is submitted: no payment write, no confirms.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { instListFactsFn, instDialogFactsFn, instSheetFactsFn } from './probe.mjs';
import { measureFn } from './measure.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const HEADLESS = process.env.HEADLESS !== '0';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: HEADLESS });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-interact-results.json', { stage: 'interact', base: {}, problems: [], ledgers: [], generatedAt: null });
results.problems = results.problems || [];
results.ledgers = results.ledgers || [];
const rerun = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerun.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerun.has(p.viewport));
results.ledgers = results.ledgers.filter((l) => !rerun.has(l.viewport));

const step = async (rec, name, fn) => {
  try { rec[name] = await fn(); } catch (e) { rec[name] = { failed: String(e).split('\n')[0].slice(0, 200) }; rec.problems.push(`${name}:${String(e).split('\n')[0].slice(0, 140)}`); }
};

let ran = 0;
for (let i = from; i < Math.min(to, ALL.length); i++) {
  const [w, h] = ALL[i];
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = { consoleErrs: [], pageErrs: [], bad: [] };
  page.on('console', (m) => { if (m.type() === 'error') led.consoleErrs.push(m.text().slice(0, 250)); });
  page.on('pageerror', (e) => led.pageErrs.push(String((e && e.message) || e).slice(0, 250)));
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.request().method()} ${r.url().slice(0, 130)}`); });
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', problems: [] };

  await step(rec, 'searchType', async () => {
    await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Installments');
    const box = page.locator('main form[role="search"] input').first();
    await box.click({ timeout: 8000 });
    // Derive a real BMR number from the first card for a deterministic hit
    const bmrText = await page.locator('main ul li').first().innerText().catch(() => '');
    const m = (bmrText || '').match(/BMR\s+(\d+)/);
    const q = m ? m[1] : '232';
    await box.fill('');
    await box.type(q, { delay: 25 });
    const typed = await box.inputValue();
    await box.press('Enter');
    await page.waitForTimeout(1600);
    const facts = await page.evaluate(instListFactsFn);
    if (typed !== q) rec.problems.push(`search:typed=${typed}`);
    if (!new RegExp(`q=${q}`).test(facts.url)) rec.problems.push(`search:url=${facts.url}`);
    if (facts.cards === 0 && !facts.emptyState) rec.problems.push(`search:no-cards-no-empty:q=${q}`);
    const mm = await page.evaluate(measureFn, { vw: w, vh: h });
    if (mm.docOverflow > 1) rec.problems.push(`search:doc-overflow:${mm.docOverflow}`);
    if (mm.offscreenControls.length) rec.problems.push(`search:offscreen:${JSON.stringify(mm.offscreenControls.slice(0, 2))}`);
    await shot(page, `interact-search-${key}.png`, false);
    return { q, typed, url: facts.url, cards: facts.cards };
  });

  await step(rec, 'chipTap', async () => {
    await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(600);
    // Href-anchored locators: text-only matching flaked once (Unpaid tap
    // landed on ?sortDir=asc); hrefs are unique and stable. Reprobed clean.
    const byHref = (frag) => page.locator(`main a[href*="${frag}"]`).first();
    const activeLink = byHref('status=ACTIVE');
    await activeLink.scrollIntoViewIfNeeded().catch(() => {});
    await activeLink.click({ timeout: 10000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(1500);
    const active = await page.evaluate(instListFactsFn);
    if (!/status=ACTIVE/.test(active.url)) rec.problems.push(`chip:active-url=${active.url}`);
    const cancelledLink = byHref('status=CANCELLED');
    await cancelledLink.scrollIntoViewIfNeeded().catch(() => {});
    await cancelledLink.click({ timeout: 10000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(1500);
    const cancelled = await page.evaluate(instListFactsFn);
    if (!/status=CANCELLED/.test(cancelled.url)) rec.problems.push(`chip:cancelled-url=${cancelled.url}`);
    // Paid/Unpaid chips are hidden when status=CANCELLED; go back to All first
    await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(800);
    const unpaidLink = byHref('paymentState=UNPAID');
    await unpaidLink.scrollIntoViewIfNeeded().catch(() => {});
    await unpaidLink.click({ timeout: 10000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(1500);
    let unpaid = await page.evaluate(instListFactsFn);
    if (!/paymentState=UNPAID/.test(unpaid.url)) {
      // Retry once via in-page click: distinguishes Playwright actionability
      // flake (second attempt lands correctly) from a genuine app defect
      // (both attempts miss). Evaluate click still exercises Next.js Link nav.
      await page.evaluate(() => { const a = [...document.querySelectorAll('main a')].find((x) => (x.getAttribute('href') || '').includes('paymentState=UNPAID')); if (a) a.click(); });
      await settle(page, 'Installments');
      await page.waitForTimeout(1500);
      unpaid = await page.evaluate(instListFactsFn);
      rec.unpaidRetry = unpaid.url;
      if (!/paymentState=UNPAID/.test(unpaid.url)) rec.problems.push(`chip:unpaid-url=${unpaid.url}`);
    }
    return { activeUrl: active.url, cancelledUrl: cancelled.url, unpaidUrl: unpaid.url };
  });

  await step(rec, 'paginationTap', async () => {
    await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(500);
    const p2 = page.locator('main nav a').filter({ hasText: /^2$/ }).first();
    const vis = await p2.isVisible().catch(() => false);
    if (!vis) return { skipped: 'no-page-2-link' };
    await p2.click({ timeout: 8000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(1200);
    const f = await page.evaluate(instListFactsFn);
    if (!/page=2/.test(f.url)) rec.problems.push(`pager:url=${f.url}`);
    const mm = await page.evaluate(measureFn, { vw: w, vh: h });
    if (mm.docOverflow > 1) rec.problems.push(`pager:doc-overflow:${mm.docOverflow}`);
    await shot(page, `interact-page2-${key}.png`, false);
    return { url: f.url, pagination: f.paginationText };
  });

  await step(rec, 'bmrLink', async () => {
    await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(400);
    const link = page.locator('main ul li a[href^="/bmrs/"]:visible').first();
    const href = await link.getAttribute('href').catch(() => null);
    if (!href) return { skipped: 'no-bmr-link' };
    await link.click({ timeout: 8000 });
    await page.waitForTimeout(2200);
    const url = page.url();
    if (!/\/bmrs\/[0-9a-f-]{36}$/.test(url)) rec.problems.push(`bmr:url=${url.slice(0, 80)}`);
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await settle(page, 'Installments');
    return { href, backUrl: page.url() };
  });

  await step(rec, 'recordSheet', async () => {
    await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(500);
    // Open first Details, then Record Payment if present (UNPAID ACTIVE first row is)
    await page.locator('main ul li button').filter({ hasText: /^Details$/ }).first().click({ timeout: 10000 });
    await page.waitForTimeout(1800);
    const dlg = await page.evaluate(instDialogFactsFn);
    if (!dlg.open) { rec.problems.push('sheet:dialog-not-open'); return { skipped: 'no-dialog' }; }
    if (!dlg.recordBtn) return { skipped: 'no-record-btn (PAID/CANCELLED row?)' };
    // Scroll scoped body to bottom so the button is tappable, then tap
    await page.evaluate(() => { const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || '')); const b = inst ? inst.querySelector('.overflow-y-auto') : null; if (b) b.scrollTop = b.scrollHeight; });
    await page.waitForTimeout(400);
    const btn = page.locator('[role="dialog"] button').filter({ hasText: /^Record Payment$/ }).first();
    const vis = await btn.isVisible().catch(() => false);
    if (!vis) { rec.problems.push('sheet:record-btn-not-visible'); return { skipped: 'not-visible' }; }
    await btn.click({ timeout: 10000 });
    await page.waitForTimeout(2200);
    const sheet = await page.evaluate(instSheetFactsFn);
    if (!sheet.open) rec.problems.push('sheet:not-open-after-tap');
    else {
      if (!sheet.inViewportH) rec.problems.push(`sheet:panel-h-outside:${JSON.stringify(sheet.panelRect)}`);
      if (sheet.overflowX > 1) rec.problems.push(`sheet:h-overflow:${sheet.overflowX}`);
      if (sheet.bodyOverflow !== 'hidden') rec.problems.push(`sheet:no-body-lock:${sheet.bodyOverflow}`);
    }
    await shot(page, `interact-sheet-${key}.png`, false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => ({
      recordOpen: [...document.querySelectorAll('[role="dialog"]')].filter((d) => /Record Payment/.test((d.querySelector('h3') || {}).textContent || '') && d.getAttribute('data-state') === 'open').length,
      bodyOverflow: document.body.style.overflow,
    }));
    if (after.recordOpen !== 0) rec.problems.push(`sheet:still-open:${after.recordOpen}`);
    if (after.bodyOverflow === 'hidden') rec.problems.push('sheet:body-lock-not-released');
    return { opened: sheet.open, step: sheet.stepText };
  });

  await step(rec, 'sortUrl', async () => {
    await page.goto(BASE + '/financial/installments?sort=amount&sortDir=desc', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(500);
    const f = await page.evaluate(instListFactsFn);
    if (f.cards === 0 && !f.emptyState) rec.problems.push('sort:no-cards');
    return { url: f.url, cards: f.cards };
  });

  const ign = led.consoleErrs.filter((t) => !/React DevTools|HMR/i.test(t));
  if (ign.length) rec.problems.push(`ledger:console:${ign.slice(0, 2).join(' | ').slice(0, 200)}`);
  if (led.pageErrs.length) rec.problems.push(`ledger:pageerror:${led.pageErrs.slice(0, 2).join(' | ').slice(0, 200)}`);
  const unexp = led.bad.filter((u) => !/favicon\.ico/.test(u));
  if (unexp.length) rec.problems.push(`ledger:http:${unexp.slice(0, 3).join(' | ').slice(0, 260)}`);
  rec.ledger = { ce: led.consoleErrs.length, pe: led.pageErrs.length, bad: led.bad.slice(0, 6) };

  await ctx.close();
  results.base[key] = rec;
  results.ledgers.push({ viewport: key, ce: rec.ledger.ce, pe: rec.ledger.pe, bad: rec.ledger.bad });
  if (rec.problems.length) results.problems.push({ viewport: key, orientation: rec.orientation, problems: rec.problems });
  ran++;
  results.generatedAt = new Date().toISOString();
  writeJson('sweep-interact-results.json', results);
}
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();
