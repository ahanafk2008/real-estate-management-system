// Targeted follow-up sweep: the cancel/bounce confirm dialogs and the four
// status variants (CANCELLED / BOUNCED / REFUNDED / Finalized) across all 28
// viewports. READ-ONLY — dialogs are dismissed with Escape, nothing confirmed.
// Results are written after every viewport so progress is observable.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { payDetailFactsFn, payDialogFactsFn } from './probe.mjs';
import { PAY_ACTIVE, PAY_ACTIVE_CHEQUE, PAY_CANCELLED, PAY_BOUNCED, PAY_REFUNDED, PAY_CLOSED_BMR } from './lib.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-dialog-results.json', { stage: 'dialog+variants', base: {}, problems: [], ledgers: [] });
results.problems = results.problems || [];
results.ledgers = results.ledgers || [];
const rerun = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerun.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerun.has(p.viewport));
results.ledgers = results.ledgers.filter((l) => !rerun.has(l.viewport));

const geo = (m, name, probs) => {
  if (!m) return;
  if (m.docOverflow > 1) probs.push(`${name}:doc-overflow:${m.docOverflow}`);
  if (m.siteOverflow.length) probs.push(`${name}:site-overflow:${JSON.stringify(m.siteOverflow.slice(0, 2))}`);
  if (m.offscreenControls.length) probs.push(`${name}:offscreen:${JSON.stringify(m.offscreenControls.slice(0, 3))}`);
  if (m.clippedControls.length) probs.push(`${name}:clipped:${JSON.stringify(m.clippedControls.slice(0, 2))}`);
  if (m.clippedText.length) probs.push(`${name}:clipped-text:${JSON.stringify(m.clippedText.slice(0, 2))}`);
  if (m.h1UnderHeader) probs.push(`${name}:h1-under-header`);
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
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.url().slice(0, 150)}`); });
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', problems: [] };
  const go = async (url) => {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, null);
    await page.waitForTimeout(300);
  };
  const openDialog = async (label) => {
    const btn = page.getByRole('button', { name: label }).first();
    const out = { tapped: false, tapError: null };
    const actionable = await btn.isVisible().catch(() => false);
    if (!actionable) {
      out.tapError = 'not-visible-at-viewport (off-canvas actions row, same overflow as finding F1)';
      rec.problems.push(`dialog:${label}-tap-offscreen:${out.tapError}`);
      await page.evaluate((lbl) => { const b = [...document.querySelectorAll('main button')].find((x) => new RegExp(lbl).test(x.textContent || '')); if (b) b.click(); }, label);
      await page.waitForTimeout(500);
      return out;
    }
    try { await btn.click({ timeout: 8000 }); out.tapped = true; }
    catch (e) {
      out.tapError = String(e).split('\n')[0].slice(0, 120);
      rec.problems.push(`dialog:${label}-tap-failed:${out.tapError}`);
      await page.evaluate((lbl) => { const b = [...document.querySelectorAll('main button')].find((x) => new RegExp(lbl).test(x.textContent || '')); if (b) b.click(); }, label);
      await page.waitForTimeout(500);
    }
    return out;
  };

  try {
    // A. Cancel dialog on the ACTIVE cash payment.
    await go(`/financial/payments/${PAY_ACTIVE}`);
    const a = await openDialog('Cancel payment');
    rec.cancel = { tapped: a.tapped, tapError: a.tapError, f: await page.evaluate(payDialogFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    const df = rec.cancel.f;
    if (!df.open) rec.problems.push('cancel-dialog:not-open');
    if (!/Cancel this payment\?/.test(df.title || '')) rec.problems.push(`cancel-dialog:title=${df.title}`);
    if ((df.changeBlocks || []).length < 2) rec.problems.push(`cancel-dialog:changeblock=${JSON.stringify(df.changeBlocks)}`);
    if (df.panelRect.t < -1 || df.panelRect.b > h + 1) rec.problems.push(`cancel-dialog:panel-outside-vp:${JSON.stringify(df.panelRect)}`);
    if (df.offscreen) rec.problems.push('cancel-dialog:panel-offscreen-h');
    if (!df.inViewportH) rec.problems.push(`cancel-dialog:panel-h-outside-vp:${JSON.stringify(df.panelRect)}`);
    if (df.overflowX > 1) rec.problems.push(`cancel-dialog:h-overflow:${df.overflowX}`);
    const cb = (df.buttons || []).find((b) => b.tag === 'BUTTON' && /Cancel payment|Confirm/.test(b.text));
    if (!cb) rec.problems.push('cancel-dialog:no-confirm-btn');
    else if (!cb.disabled) rec.problems.push('cancel-dialog:confirm-enabled-without-reason');
    const ta = (df.buttons || []).find((b) => b.tag === 'TEXTAREA');
    if (!ta) rec.problems.push('cancel-dialog:no-reason-field');
    else if (!ta.inView) rec.problems.push(`cancel-dialog:reason-out-of-view:${JSON.stringify(ta.rect)}`);
    for (const b of df.buttons || []) if (b.tag === 'BUTTON' && !b.inView) rec.problems.push(`cancel-dialog:btn-out-of-view:${b.text}:${JSON.stringify(b.rect)}`);
    if (df.bodyOverflow !== 'hidden') rec.problems.push(`cancel-dialog:no-body-lock:${df.bodyOverflow}`);
    if (df.tabCount === 0) rec.problems.push('cancel-dialog:no-focusables');
    if ((df.scrollers || []).length) rec.problems.push(`cancel-dialog:inner-scrollers:${JSON.stringify(df.scrollers.slice(0, 2))}`);
    geo(rec.cancel.m, 'cancel-dialog', rec.problems);
    rec.cancel.shot = await shot(page, `dialog2-cancel-${key}.png`, false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
    rec.cancel.afterEsc = await page.evaluate(() => ({
      openDialogs: [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getAttribute('data-state') === 'open').length,
      paymentDialogMounted: [...document.querySelectorAll('[role="dialog"]')].filter((d) => /Cancel this payment\?|Bounce this cheque\?/.test((d.querySelector('h3') || {}).textContent || '')).length,
      bodyOverflow: document.body.style.overflow,
      active: (document.activeElement ? (document.activeElement.textContent || '') : '').replace(/\s+/g, ' ').trim().slice(0, 30),
    }));
    const ae = rec.cancel.afterEsc;
    if (ae.paymentDialogMounted !== 0) rec.problems.push(`cancel-dialog:still-mounted:${ae.paymentDialogMounted}`);
    if (ae.bodyOverflow === 'hidden') rec.problems.push('cancel-dialog:body-lock-not-released');
    if (a.tapped && !/Cancel payment/.test(ae.active || '')) rec.problems.push(`cancel-dialog:focus-not-restored:${ae.active}`);
  } catch (e) { rec.problems.push('error-cancel:' + String(e).split('\n')[0].slice(0, 200)); }

  try {
    // B. Bounce dialog on the CHEQUE payment (enabled only for cheques).
    await go(`/financial/payments/${PAY_ACTIVE_CHEQUE}`);
    const b0 = await page.evaluate(payDetailFactsFn);
    rec.cheque = { f: b0, m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    const bounceBtn = page.getByRole('button', { name: 'Bounce cheque' }).first();
    const disabled = await bounceBtn.isDisabled().catch(() => null);
    rec.cheque.bounceDisabled = disabled;
    if (disabled !== false) rec.problems.push(`cheque:bounce-disabled=${disabled}`);
    if (!/Cheque/.test((b0.rows || {}).Method || '')) rec.problems.push(`cheque:method=${(b0.rows || {}).Method}`);
    geo(rec.cheque.m, 'cheque', rec.problems);
    const b1 = await openDialog('Bounce cheque');
    rec.bounce = { tapped: b1.tapped, tapError: b1.tapError, f: await page.evaluate(payDialogFactsFn) };
    const bf = rec.bounce.f;
    if (!bf.open) rec.problems.push('bounce-dialog:not-open');
    if (!/Bounce this cheque\?/.test(bf.title || '')) rec.problems.push(`bounce-dialog:title=${bf.title}`);
    if (bf.panelRect.t < -1 || bf.panelRect.b > h + 1) rec.problems.push(`bounce-dialog:panel-outside-vp:${JSON.stringify(bf.panelRect)}`);
    const bOff = (bf.buttons || []).filter((b) => !b.inView);
    if (bOff.length) rec.problems.push(`bounce-dialog:off-view:${JSON.stringify(bOff.slice(0, 2))}`);
    rec.bounce.shot = await shot(page, `dialog2-bounce-${key}.png`, false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    rec.bounce.mounted = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].filter((d) => /Bounce this cheque\?/.test((d.querySelector('h3') || {}).textContent || '')).length);
    if (rec.bounce.mounted !== 0) rec.problems.push(`bounce-dialog:still-mounted:${rec.bounce.mounted}`);
  } catch (e) { rec.problems.push('error-bounce:' + String(e).split('\n')[0].slice(0, 200)); }

  try {
    // C. Status variants.
    await go(`/financial/payments/${PAY_CANCELLED}`);
    rec.cancelled = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if ((rec.cancelled.f.rows || {}).Status !== 'Cancelled') rec.problems.push(`cancelled:status=${(rec.cancelled.f.rows || {}).Status}`);
    if (!/This payment is final/.test(JSON.stringify({ t: rec.cancelled.f.lockedText, a: (rec.cancelled.f.actions || []).map((x) => x.text) }))) rec.problems.push('cancelled:no-final-copy');
    if ((rec.cancelled.f.actions || []).some((x) => /Cancel payment|Refund|Bounce/.test(x.text))) rec.problems.push('cancelled:destructive-actions-visible');
    geo(rec.cancelled.m, 'cancelled', rec.problems);
    rec.cancelled.shot = await shot(page, `variant-cancelled-${key}.png`, false);

    await go(`/financial/payments/${PAY_BOUNCED}`);
    rec.bounced = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!/Bounced/.test((rec.bounced.f.rows || {}).Status || '')) rec.problems.push(`bounced:status=${(rec.bounced.f.rows || {}).Status}`);
    if (!(rec.bounced.f.rows || {})['Bounce reason']) rec.problems.push('bounced:no-bounce-reason-row');
    if (!(rec.bounced.f.rows || {})['Bounced at']) rec.problems.push('bounced:no-bounced-at-row');
    geo(rec.bounced.m, 'bounced', rec.problems);
    rec.bounced.shot = await shot(page, `variant-bounced-${key}.png`, false);

    await go(`/financial/payments/${PAY_REFUNDED}`);
    rec.refunded = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!(rec.refunded.f.cardTitles || []).some((t) => /^Refunds \(\d+\)/.test(t))) rec.problems.push(`refunded:no-refunds-card:${JSON.stringify(rec.refunded.f.cardTitles)}`);
    if ((rec.refunded.f.rows || {})['Net received'] === (rec.refunded.f.rows || {}).Amount) rec.problems.push(`refunded:net==amount:${(rec.refunded.f.rows || {})['Net received']}`);
    geo(rec.refunded.m, 'refunded', rec.problems);

    await go(`/financial/payments/${PAY_CLOSED_BMR}`);
    rec.finalized = { f: await page.evaluate(payDetailFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if ((rec.finalized.f.rows || {}).Status !== 'Active') rec.problems.push(`finalized:status=${(rec.finalized.f.rows || {}).Status}`);
    if (!/Finalized/.test((rec.finalized.f.rows || {}).State || '')) rec.problems.push(`finalized:no-state-cell:${JSON.stringify((rec.finalized.f.rows || {}).State)}`);
    if (!/unavailable/i.test(JSON.stringify(rec.finalized.f))) rec.problems.push('finalized:no-locked-copy');
    if ((rec.finalized.f.actions || []).some((x) => /Cancel payment|Refund|Bounce/.test(x.text))) rec.problems.push('finalized:destructive-actions-visible');
    geo(rec.finalized.m, 'finalized', rec.problems);
    rec.finalized.shot = await shot(page, `variant-finalized-${key}.png`, false);
  } catch (e) { rec.problems.push('error-variants:' + String(e).split('\n')[0].slice(0, 200)); }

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
  results.generatedAt = new Date().toISOString();
  writeJson('sweep-dialog-results.json', results); // incremental: progress observable
}
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();

