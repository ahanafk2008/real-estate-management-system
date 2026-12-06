// Detail-page sweep: ACTIVE (with cancel/bounce dialogs) + BOUNCED + CANCELLED
// + Finalized (closed-BMR) + Refunded fixtures, across the viewport matrix.
// READ-ONLY: dialogs are opened and dismissed with Escape; nothing is confirmed.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { payDetailFactsFn, payDialogFactsFn } from './probe.mjs';
import {
  PAY_ACTIVE, PAY_ACTIVE_CHEQUE, PAY_CANCELLED, PAY_BOUNCED, PAY_REFUNDED, PAY_CLOSED_BMR,
} from './lib.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-detail-results.json', { stage: 'detail', base: {}, problems: [], ledgers: [] });
results.problems = results.problems || [];
results.ledgers = results.ledgers || [];
const rerun = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerun.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerun.has(p.viewport));
results.ledgers = results.ledgers.filter((l) => !rerun.has(l.viewport));

export function geoProbs(rec, name) {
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


let ran = 0;
for (let i = from; i < Math.min(to, ALL.length); i++) {
  const [w, h] = ALL[i];
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = ledgerFor(page);
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', problems: [] };
  const go = async (url) => {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, null);
    await page.waitForTimeout(250);
  };
  try {
    // 1. ACTIVE CASH payment on an ACTIVE BMR — the full-action screen.
    await go(`/financial/payments/${PAY_ACTIVE}`);
    rec.active = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (rec.active.f.notFound) rec.problems.push('active:404-rendered');
    if (!rec.active.f.h1) rec.problems.push('active:no-h1');
    if (!rec.active.f.actions.some((a) => /^Edit$/.test(a.text))) rec.problems.push('active:no-edit');
    if (!rec.active.f.actions.some((a) => /Cancel payment/.test(a.text))) rec.problems.push('active:no-cancel');
    if (!rec.active.f.actions.some((a) => /Refund/.test(a.text))) rec.problems.push('active:no-refund');
    if (!rec.active.f.actions.some((a) => /Receipt/.test(a.text))) rec.problems.push('active:no-receipt-btn');
    if (rec.active.f.rows.Status !== 'Active') rec.problems.push(`active:status=${rec.active.f.rows.Status}`);
    if (rec.active.f.rows.State) rec.problems.push(`active:unexpected-state=${rec.active.f.rows.State}`);
    if (!rec.active.f.tables.some((t) => t.caption === 'Allocation breakdown')) rec.problems.push('active:no-allocation-card');
    for (const p of geoProbs(rec.active, 'active')) rec.problems.push(p);
    rec.active.shot = await shot(page, `detail-active-${key}.png`, false);

    // 2. Cancel-confirm dialog: open, measure, dismiss with Escape, verify focus.
    // A real user tap is attempted first; if the control sits outside the
    // viewport the failure is logged and the dialog is force-opened so its own
    // geometry can still be audited at this width.
    const cancelBtn = page.getByRole('button', { name: 'Cancel payment' }).first();
    let opened = false; let tapError = null;
    try {
      await cancelBtn.click({ timeout: 8000 });
      opened = true;
    } catch (e) {
      tapError = String(e).split('\n')[0].slice(0, 160);
      rec.problems.push(`dialog:open-tap-failed:${tapError}`);
      await page.evaluate(() => {
        const b = [...document.querySelectorAll('main button')].find((x) => /Cancel payment/.test(x.textContent || ''));
        if (b) b.click();
      });
      try { await page.waitForSelector('[role="dialog"][data-state="open"]', { timeout: 6000 }); opened = true; } catch { /* stays false */ }
    }
    if (!opened) rec.problems.push('dialog:cancel-could-not-open');
    await page.waitForTimeout(220);
    rec.dialog = { f: await page.evaluate(payDialogFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }), variant: 'cancel' };
    const df = rec.dialog.f;
    if (!df.open) rec.problems.push('dialog:cancel-not-open');
    if (!/Cancel this payment\?/.test(df.title || '')) rec.problems.push(`dialog:title=${df.title}`);
    if (df.changeBlocks.length < 2) rec.problems.push(`dialog:changeblock=${JSON.stringify(df.changeBlocks)}`);
    if (df.inert) rec.problems.push('dialog:overlay-inert-while-open');
    if (df.panelRect.t < -1 || df.panelRect.b > h + 1) rec.problems.push(`dialog:panel-outside-vp:${JSON.stringify(df.panelRect)}`);
    if (df.offscreen) rec.problems.push('dialog:panel-offscreen-h');
    if (df.overflowX > 1) rec.problems.push(`dialog:panel-h-overflow:${df.overflowX}`);
    const confirmBtn = df.buttons.find((b) => b.tag === 'BUTTON' && /Cancel payment|Confirm/.test(b.text));
    if (!confirmBtn) rec.problems.push('dialog:no-confirm-btn');
    else if (!confirmBtn.disabled) rec.problems.push('dialog:confirm-enabled-without-reason');
    const reasonArea = df.buttons.find((b) => b.tag === 'TEXTAREA');
    if (!reasonArea) rec.problems.push('dialog:no-reason-field');
    else if (!reasonArea.inView) rec.problems.push(`dialog:reason-out-of-view:${JSON.stringify(reasonArea.rect)}`);
    for (const b of df.buttons) if (b.tag === 'BUTTON' && !b.inView) rec.problems.push(`dialog:btn-out-of-view:${b.text}:${JSON.stringify(b.rect)}`);
    if (df.bodyOverflow !== 'hidden') rec.problems.push(`dialog:no-body-lock:${df.bodyOverflow}`);
    if (df.tabCount === 0) rec.problems.push('dialog:no-focusables');
    if (df.scrollers.length) rec.problems.push(`dialog:inner-scrollers:${JSON.stringify(df.scrollers.slice(0, 2))}`);
    rec.dialog.shot = await shot(page, `dialog-cancel-${key}.png`, false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
    const afterEsc = await page.evaluate(() => ({
      openDialogs: document.querySelectorAll('[role="dialog"][data-state="open"]').length,
      remaining: document.querySelectorAll('[role="dialog"]').length,
      bodyOverflow: document.body.style.overflow,
      active: document.activeElement ? (document.activeElement.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30) : null,
    }));
    rec.escClose = afterEsc;
    if (afterEsc.openDialogs !== 0) rec.problems.push('dialog:esc-did-not-close');
    if (afterEsc.remaining !== 0) rec.problems.push(`dialog:left-mounted:${afterEsc.remaining}`);
    if (afterEsc.bodyOverflow === 'hidden') rec.problems.push('dialog:body-lock-not-released');
    if (!/Cancel payment/.test(afterEsc.active || '')) rec.problems.push(`dialog:focus-not-restored:${afterEsc.active}`);

    // 3. Bounce dialog on the CHEQUE payment (Bounce enabled only for cheques).
    await go(`/financial/payments/${PAY_ACTIVE_CHEQUE}`);
    rec.cheque = { f: await page.evaluate(payDetailFactsFn) };
    const bounceBtn = page.getByRole('button', { name: 'Bounce cheque' }).first();
    const bounceDisabled = await bounceBtn.isDisabled().catch(() => null);
    rec.cheque.bounceDisabled = bounceDisabled;
    if (bounceDisabled !== false) rec.problems.push(`cheque:bounce-disabled=${bounceDisabled}`);
    if (!/Cheque/.test(rec.cheque.f.rows.Method || '')) rec.problems.push(`cheque:method=${rec.cheque.f.rows.Method}`);
    for (const p of geoProbs(rec.cheque, 'cheque')) rec.problems.push(p);
    await bounceBtn.click({ timeout: 15000 });
    await page.waitForSelector('[role="dialog"][data-state="open"]', { timeout: 10000 });
    await page.waitForTimeout(220);
    rec.bounceDialog = { f: await page.evaluate(payDialogFactsFn) };
    if (!/Bounce this cheque\?/.test(rec.bounceDialog.f.title || '')) rec.problems.push(`bounce-dialog:title=${rec.bounceDialog.f.title}`);
    if (rec.bounceDialog.f.panelRect.b > h + 1 || rec.bounceDialog.f.panelRect.t < -1) rec.problems.push(`bounce-dialog:outside-vp:${JSON.stringify(rec.bounceDialog.f.panelRect)}`);
    const bOff = rec.bounceDialog.f.buttons.filter((b) => !b.inView);
    if (bOff.length) rec.problems.push(`bounce-dialog:off-view:${JSON.stringify(bOff.slice(0, 2))}`);
    rec.bounceDialog.shot = await shot(page, `dialog-bounce-${key}.png`, false);
    await page.keyboard.press('Escape');

    // 4. Status variants (read-only): CANCELLED, BOUNCED, REFUNDED, Finalized.
    await go(`/financial/payments/${PAY_CANCELLED}`);
    rec.cancelled = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (rec.cancelled.f.rows.Status !== 'Cancelled') rec.problems.push(`cancelled:status=${rec.cancelled.f.rows.Status}`);
    if (!/This payment is final/.test(JSON.stringify(rec.cancelled.f))) rec.problems.push('cancelled:no-final-copy');
    if (rec.cancelled.f.actions.some((a) => /Cancel payment|Refund|Bounce/.test(a.text))) rec.problems.push('cancelled:destructive-actions-visible');
    for (const p of geoProbs(rec.cancelled, 'cancelled')) rec.problems.push(p);

    await go(`/financial/payments/${PAY_BOUNCED}`);
    rec.bounced = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!/Bounced/.test(rec.bounced.f.rows.Status || '')) rec.problems.push(`bounced:status=${rec.bounced.f.rows.Status}`);
    if (!rec.bounced.f.rows['Bounce reason']) rec.problems.push('bounced:no-bounce-reason-row');
    if (!rec.bounced.f.rows['Bounced at']) rec.problems.push('bounced:no-bounced-at-row');
    for (const p of geoProbs(rec.bounced, 'bounced')) rec.problems.push(p);
    rec.bounced.shot = await shot(page, `detail-bounced-${key}.png`, false);

    await go(`/financial/payments/${PAY_REFUNDED}`);
    rec.refunded = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!rec.refunded.f.cardTitles.some((t) => /^Refunds \(\d+\)/.test(t))) rec.problems.push(`refunded:no-refunds-card:${JSON.stringify(rec.refunded.f.cardTitles)}`);
    if (rec.refunded.f.rows['Net received'] === rec.refunded.f.rows.Amount) rec.problems.push(`refunded:net==amount:${rec.refunded.f.rows['Net received']}`);
    for (const p of geoProbs(rec.refunded, 'refunded')) rec.problems.push(p);

    await go(`/financial/payments/${PAY_CLOSED_BMR}`);
    rec.finalized = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (rec.finalized.f.rows.Status !== 'Active') rec.problems.push(`finalized:status=${rec.finalized.f.rows.Status}`);
    if (!/Finalized/.test(rec.finalized.f.rows.State || '')) rec.problems.push(`finalized:no-state-cell:${JSON.stringify(rec.finalized.f.rows.State)}`);
    if (!/unavailable/i.test(JSON.stringify(rec.finalized.f))) rec.problems.push('finalized:no-locked-copy');
    if (rec.finalized.f.actions.some((a) => /Cancel payment|Refund|Bounce/.test(a.text))) rec.problems.push('finalized:destructive-actions-visible');
    for (const p of geoProbs(rec.finalized, 'finalized')) rec.problems.push(p);
    rec.finalized.shot = await shot(page, `detail-finalized-${key}.png`, false);
  } catch (e) { rec.problems.push('error-detail:' + String(e).slice(0, 220)); }
  await ctx.close();
  results.base[key] = rec;
  results.ledgers.push({ viewport: key, ce: led.consoleErrs.length, pe: led.pageErrs.length, bad: led.bad.slice(0, 8) });
  const ign = led.consoleErrs.filter((t) => !/React DevTools|HMR/i.test(t));
  if (ign.length) rec.problems.push(`ledger:console:${ign.slice(0, 2).join(' | ').slice(0, 220)}`);
  if (led.pageErrs.length) rec.problems.push(`ledger:pageerror:${led.pageErrs.slice(0, 2).join(' | ').slice(0, 220)}`);
  const unexp = led.bad.filter((u) => !/favicon\.ico/.test(u));
  if (unexp.length) rec.problems.push(`ledger:http:${unexp.slice(0, 3).join(' | ').slice(0, 250)}`);
  if (rec.problems.length) results.problems.push({ viewport: key, orientation: rec.orientation, problems: rec.problems });
  ran++;
}
results.generatedAt = new Date().toISOString();
writeJson('sweep-detail-results.json', results);
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();

