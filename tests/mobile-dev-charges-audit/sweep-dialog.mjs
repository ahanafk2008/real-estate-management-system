// Dev Charges details-dialog sweep: open via Details button, measure geometry,
// internal scroll to bottom/back, touch-swipe simulation, close/reopen/Escape.
// READ-ONLY: no form submits.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { dcDialogFactsFn } from './probe.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const HEADLESS = process.env.HEADLESS !== '0';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: HEADLESS });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const results = readJson('sweep-dialog-results.json', { stage: 'dialog', base: {}, problems: [], ledgers: [], generatedAt: null });
results.problems = results.problems || [];
results.ledgers = results.ledgers || [];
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
    await page.goto(BASE + '/financial/dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Development Charges');
    await page.waitForTimeout(600);
    const openBtn = page.locator('main ul li button').filter({ hasText: /^Details$/ }).first();
    const vis = await openBtn.isVisible().catch(() => false);
    if (!vis) { rec.skipped = 'no-details-button (empty list?)'; }
    else {
      // Touch reachability of the Details button before opening
      const btnBox = await openBtn.boundingBox().catch(() => null);
      rec.touchBtn = btnBox ? { x: Math.round(btnBox.x), y: Math.round(btnBox.y), w: Math.round(btnBox.width), h: Math.round(btnBox.height), inViewH: btnBox.x >= -1 && (btnBox.x + btnBox.width) <= w + 1 } : null;
      if (btnBox && (btnBox.x < -1 || btnBox.x + btnBox.width > w + 1)) rec.problems.push(`touch:details-btn-h-outside:${JSON.stringify(rec.touchBtn)}`);
      await openBtn.scrollIntoViewIfNeeded().catch(() => {});
      await openBtn.tap({ timeout: 10000 }).catch(async () => { await openBtn.click({ timeout: 10000 }); });
      await page.waitForTimeout(2000);
      let dlg = await page.evaluate(dcDialogFactsFn);
      rec.open = dlg;
      if (!dlg.open) rec.problems.push('dialog:not-open-after-tap');
      else {
        if (!dlg.inViewportH) rec.problems.push(`dialog:h-outside:${JSON.stringify(dlg.panelRect)}`);
        if (dlg.panelOutsideV) rec.problems.push(`dialog:v-outside:${JSON.stringify(dlg.panelRect)}`);
        if (dlg.overflowX > 1) rec.problems.push(`dialog:h-overflow:${dlg.overflowX}`);
        if (dlg.bodyOverflow !== 'hidden') rec.problems.push(`dialog:no-body-lock:${dlg.bodyOverflow}`);
        if (!dlg.closeBtn) rec.problems.push('dialog:no-close-btn');
        else if (!dlg.closeBtn.inViewH || !dlg.closeBtn.inViewV) rec.problems.push(`dialog:close-unreachable:${JSON.stringify(dlg.closeBtn.rect)}`);
        if (dlg.loading) rec.problems.push('dialog:still-loading-after-2s');
        if (dlg.error) rec.problems.push(`dialog:load-error:${(dlg.paymentHistory && dlg.paymentHistory.text || '').slice(0, 80)}`);
      }
      rec.shotOpen = await shot(page, `dialog-open-${key}.png`, false);

      // Slow/medium/fast swipe simulation inside dialog body + bottom reach
      const swipe = await page.evaluate(async () => {
        const out = { scrolled: false, bottom: null, top: null, bgScrollY: window.scrollY };
        const dlgEl = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Development Charge Details/.test((d.querySelector('h3') || {}).textContent || '') && d.getAttribute('data-state') === 'open');
        const body = dlgEl ? dlgEl.querySelector('.sheet-panel .overflow-y-auto') : null;
        if (!body) return { ...out, noBody: true };
        const step = (dy) => new Promise((res) => {
          const steps = 12;
          let n = 0;
          const tick = () => {
            body.scrollTop += dy / steps;
            if (++n < steps) requestAnimationFrame(tick);
            else res();
          };
          tick();
        });
        await step(120); // slow up
        await step(260); // medium up
        body.scrollTop = body.scrollHeight; // fast to bottom
        await new Promise((r) => setTimeout(r, 250));
        out.bottom = { scrollTop: Math.round(body.scrollTop), scrollH: body.scrollHeight, clientH: body.clientHeight };
        out.scrolled = body.scrollTop > 0 || body.scrollHeight <= body.clientHeight + 1;
        // Footer/link reachability at bottom
        const links = dlgEl ? [...dlgEl.querySelectorAll('a')].map((a) => { const r = a.getBoundingClientRect(); return { text: (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30), b: Math.round(r.bottom), vh: innerHeight }; }) : [];
        out.linksAtBottom = links.slice(0, 6);
        // swipe back down to top
        body.scrollTop = 0;
        await new Promise((r) => setTimeout(r, 250));
        out.top = { scrollTop: Math.round(body.scrollTop) };
        out.bgScrollY = window.scrollY;
        const panel = dlgEl.querySelector('.sheet-panel');
        const pr = panel.getBoundingClientRect();
        out.panelAfter = { l: Math.round(pr.left), r: Math.round(pr.right), t: Math.round(pr.top), b: Math.round(pr.bottom), vw: innerWidth, vh: innerHeight };
        return out;
      });
      rec.swipe = swipe;
      if (swipe && swipe.panelAfter && (swipe.panelAfter.l < -1 || swipe.panelAfter.r > swipe.panelAfter.vw + 1)) rec.problems.push(`dialog:swipe-h-shift:${JSON.stringify(swipe.panelAfter)}`);
      if (swipe && swipe.bgScrollY > 2) rec.problems.push(`dialog:bg-scroll-behind:${swipe.bgScrollY}`);
      rec.shotBottom = await shot(page, `dialog-bottom-${key}.png`, false);

      // Close via X, reopen, Escape dismissal + scroll-lock restoration
      await page.locator('[role="dialog"] button[aria-label="Close"]').first().click({ timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(700);
      const afterClose = await page.evaluate(() => ({ open: [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getAttribute('data-state') === 'open').length, bodyOverflow: document.body.style.overflow }));
      rec.afterClose = afterClose;
      if (afterClose.open !== 0) rec.problems.push(`dialog:still-open-after-x:${afterClose.open}`);
      if (afterClose.bodyOverflow === 'hidden') rec.problems.push('dialog:body-lock-not-released-after-x');
      // reopen
      await page.locator('main ul li button').filter({ hasText: /^Details$/ }).first().click({ timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(1800);
      const reopen = await page.evaluate(dcDialogFactsFn);
      rec.reopen = { open: reopen.open, title: reopen.title, loading: reopen.loading, error: reopen.error };
      if (!reopen.open) rec.problems.push('dialog:not-open-after-reopen');
      rec.shotReopen = await shot(page, `dialog-reopen-${key}.png`, false);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(700);
      const afterEsc = await page.evaluate(() => ({ open: [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getAttribute('data-state') === 'open').length, bodyOverflow: document.body.style.overflow }));
      rec.afterEsc = afterEsc;
      if (afterEsc.open !== 0) rec.problems.push(`dialog:esc-no-dismiss:${afterEsc.open}`);
      if (afterEsc.bodyOverflow === 'hidden') rec.problems.push('dialog:body-lock-not-released-after-esc');

      const m = await page.evaluate(measureFn, { vw: w, vh: h });
      if (m.docOverflow > 1) rec.problems.push(`dialog-page:doc-overflow:${m.docOverflow}`);
      if (m.offscreenControls.length) rec.problems.push(`dialog-page:offscreen:${JSON.stringify(m.offscreenControls.slice(0, 2))}`);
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
  writeJson('sweep-dialog-results.json', results);
}
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();
