// Installments dialog + touch/swipe sweep across the 28-viewport matrix.
// READ-ONLY: opens Details dialog, scrolls/swipes inside, closes with Escape,
// reopens. Record Payment sheet is opened read-only and dismissed (no submit).
// v2: scopes all dialog queries to the Installment Details dialog (the app
// shell keeps 2 baseline dialogs mounted) and treats docScrollY as a delta.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { instDialogFactsFn } from './probe.mjs';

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

function geoProbs(m, name) {
  const p = [];
  if (!m) return p;
  if (m.docOverflow > 1) p.push(`${name}:doc-overflow:${m.docOverflow}`);
  if (m.siteOverflow.length) p.push(`${name}:site-overflow:${JSON.stringify(m.siteOverflow.slice(0, 2))}`);
  if (m.offscreenControls.length) p.push(`${name}:offscreen:${JSON.stringify(m.offscreenControls.slice(0, 3))}`);
  if (m.clippedControls.length) p.push(`${name}:clipped:${JSON.stringify(m.clippedControls.slice(0, 2))}`);
  if (m.h1UnderHeader) p.push(`${name}:h1-under-header`);
  return p;
}

const SCOPED_BODY = `(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find((x) => /Installment Details/.test((x.querySelector('h3') || {}).textContent || '')); return d ? d.querySelector('.overflow-y-auto') : null; })()`;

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
    await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Installments');
    await page.waitForTimeout(600);
    rec.list = { facts: { cards: await page.evaluate(() => document.querySelectorAll('main ul li').length) }, m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    for (const p of geoProbs(rec.list.m, 'list')) rec.problems.push(p);
    const docWBefore = await page.evaluate(() => document.documentElement.scrollWidth);

    const detailsBtn = page.locator('main ul li button').filter({ hasText: /^Details$/ }).first();
    const visible = await detailsBtn.isVisible().catch(() => false);
    if (!visible) rec.problems.push('dialog:details-btn-not-visible');
    else {
      await detailsBtn.scrollIntoViewIfNeeded().catch(() => {});
      await detailsBtn.click({ timeout: 10000 });
    }
    await page.waitForTimeout(1800);
    rec.dialog = { f: await page.evaluate(instDialogFactsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    const df = rec.dialog.f;
    if (!df.open) rec.problems.push('dialog:not-open');
    else {
      if (!/Installment Details/.test(df.title || '')) rec.problems.push(`dialog:title=${(df.title || '').slice(0, 60)}`);
      if (df.loading) rec.problems.push('dialog:still-loading-after-1.8s');
      if (df.error) rec.problems.push(`dialog:load-error`);
      if (!df.inViewportH) rec.problems.push(`dialog:panel-h-outside-vp:${JSON.stringify(df.panelRect)}`);
      if (df.panelOutsideV) rec.problems.push(`dialog:panel-v-outside-vp:${JSON.stringify(df.panelRect)}-vh=${h}`);
      if (df.overflowX > 1) rec.problems.push(`dialog:h-overflow:${df.overflowX}`);
      if (df.bodyOverflow !== 'hidden') rec.problems.push(`dialog:no-body-lock:${df.bodyOverflow}`);
      if (df.tabCount === 0 && !df.loading && !df.error) rec.problems.push('dialog:no-focusables');
      for (const p of geoProbs(rec.dialog.m, 'dialog')) rec.problems.push(p);
    }
    rec.dialog.shot = await shot(page, `dialog-open-${key}.png`, false);

    if (df.open) {
      const swipe = await page.evaluate(async () => {
        const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || ''));
        const panel = inst ? inst.querySelector('.sheet-panel') : null;
        const body = inst ? inst.querySelector('.overflow-y-auto') : null;
        const docW = () => document.documentElement.scrollWidth;
        const panelRect = () => { const r = (panel || document.body).getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right) }; };
        const out = { w0: docW(), y0: window.scrollY, body0: body ? body.scrollTop : -1, panel0: panelRect(), steps: [] };
        if (!body) { out.noBody = true; return out; }
        const maxTop = Math.max(0, body.scrollHeight - body.clientHeight);
        for (let k = 0; k < 5; k++) { body.scrollTop = Math.min(maxTop, body.scrollTop + 40); await new Promise((r) => setTimeout(r, 60)); }
        out.steps.push({ name: 'slow-up', scrollTop: body.scrollTop, docW: docW(), panel: panelRect(), docScrollY: window.scrollY });
        for (let k = 0; k < 4; k++) { body.scrollTop = Math.min(maxTop, body.scrollTop + 150); await new Promise((r) => setTimeout(r, 40)); }
        out.steps.push({ name: 'medium-up', scrollTop: body.scrollTop, docW: docW(), panel: panelRect(), docScrollY: window.scrollY });
        body.scrollTop = maxTop;
        await new Promise((r) => setTimeout(r, 200));
        out.steps.push({ name: 'fast-bottom', scrollTop: body.scrollTop, maxTop, docW: docW(), panel: panelRect(), docScrollY: window.scrollY });
        body.scrollTop = Math.max(0, body.scrollTop - 300);
        await new Promise((r) => setTimeout(r, 120));
        out.steps.push({ name: 'down', scrollTop: body.scrollTop, docW: docW(), panel: panelRect(), docScrollY: window.scrollY });
        body.scrollTop = 0;
        await new Promise((r) => setTimeout(r, 150));
        out.steps.push({ name: 'top', scrollTop: body.scrollTop, docW: docW(), panel: panelRect(), docScrollY: window.scrollY });
        out.wEnd = docW();
        out.yEnd = window.scrollY;
        return out;
      });
      rec.swipe = swipe;
      const widths = [swipe.w0, ...(swipe.steps || []).map((s) => s.docW), swipe.wEnd].filter((x) => typeof x === 'number');
      if (new Set(widths).size > 1) rec.problems.push(`swipe:doc-width-changed:${JSON.stringify(widths.slice(0, 5))}`);
      const yVals = [swipe.y0, ...(swipe.steps || []).map((s) => s.docScrollY), swipe.yEnd].filter((x) => typeof x === 'number');
      if (yVals.length && Math.max(...yVals) - Math.min(...yVals) > 2) rec.problems.push(`swipe:body-scrolled-behind-modal:delta=${Math.max(...yVals) - Math.min(...yVals)}`);
      for (const s of swipe.steps || []) {
        const dp = s.panel, p0 = swipe.panel0;
        if (dp && p0 && (Math.abs(dp.t - p0.t) > 2 || Math.abs(dp.l - p0.l) > 2 || Math.abs(dp.r - p0.r) > 2)) rec.problems.push(`swipe:dialog-repositioned:${s.name}:${JSON.stringify(dp)}`);
      }
      const reach = await page.evaluate(() => {
        const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || ''));
        const btn = inst ? [...inst.querySelectorAll('button')].find((b) => /Record Payment/.test(b.textContent)) : null;
        if (!btn) return { present: false };
        const r = btn.getBoundingClientRect();
        const body = inst.querySelector('.overflow-y-auto');
        return { present: true, rect: { t: Math.round(r.top), b: Math.round(r.bottom) }, vh: innerHeight, bodyScrollH: body ? body.scrollHeight : null, bodyClientH: body ? body.clientHeight : null };
      });
      rec.recordReach = reach;
      if (reach.present && reach.bodyScrollH > reach.bodyClientH) {
        await page.evaluate(() => { const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || '')); const b = inst ? inst.querySelector('.overflow-y-auto') : null; if (b) b.scrollTop = b.scrollHeight; });
        await page.waitForTimeout(300);
        const vis = await page.evaluate(() => {
          const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || ''));
          const btn = inst ? [...inst.querySelectorAll('button')].find((b) => /Record Payment/.test(b.textContent)) : null;
          if (!btn) return null;
          const r = btn.getBoundingClientRect();
          return { t: Math.round(r.top), b: Math.round(r.bottom), vh: innerHeight, inView: r.top >= -1 && r.bottom <= innerHeight + 1 };
        });
        rec.recordReach.afterScroll = vis;
        if (vis && !vis.inView) rec.problems.push(`sheet:record-btn-unreachable:${JSON.stringify(vis)}`);
      }
      rec.swipe.shotBottom = await (async () => {
        await page.evaluate(() => { const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || '')); const b = inst ? inst.querySelector('.overflow-y-auto') : null; if (b) b.scrollTop = b.scrollHeight; });
        await page.waitForTimeout(300);
        return await shot(page, `dialog-bottom-${key}.png`, false);
      })();
      await page.evaluate(() => { const inst = [...document.querySelectorAll('[role="dialog"]')].find((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || '')); const b = inst ? inst.querySelector('.overflow-y-auto') : null; if (b) b.scrollTop = 0; });
      await page.waitForTimeout(250);

      await page.keyboard.press('Escape');
      await page.waitForTimeout(600);
      rec.afterEsc = await page.evaluate(() => ({
        openDialogs: [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getAttribute('data-state') === 'open').length,
        installmentMounted: [...document.querySelectorAll('[role="dialog"]')].filter((d) => /Installment Details/.test((d.querySelector('h3') || {}).textContent || '')).length,
        bodyOverflow: document.body.style.overflow,
      }));
      if (rec.afterEsc.installmentMounted !== 0) rec.problems.push(`dialog:still-mounted:${rec.afterEsc.installmentMounted}`);
      if (rec.afterEsc.bodyOverflow === 'hidden') rec.problems.push('dialog:body-lock-not-released');
      const docWAfter = await page.evaluate(() => document.documentElement.scrollWidth);
      if (docWAfter !== docWBefore) rec.problems.push(`dialog:doc-width-changed:${docWBefore}->${docWAfter}`);

      const btn2 = page.locator('main ul li button').first();
      try {
        await btn2.click({ timeout: 8000 });
        await page.waitForTimeout(1500);
        rec.reopen = await page.evaluate(instDialogFactsFn);
        if (!rec.reopen.open) rec.problems.push('dialog:reopen-failed');
        else rec.reopen.shot = await shot(page, `dialog-reopen-${key}.png`, false);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      } catch (e) { rec.problems.push('dialog:reopen-error:' + String(e).split('\n')[0].slice(0, 120)); }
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
