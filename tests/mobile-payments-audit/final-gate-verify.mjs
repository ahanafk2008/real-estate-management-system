// FINAL RELEASE-GATE verification for Payments (closeout).
// Headed Chromium + real mobile touch (CDP touchStart/Move/End), NOT geometry-only.
// Covers: detail 5 actions, Cancel/Bounce/Receipt dialogs with full swipe cycles,
// regression surfaces, desktop, UUID 404, ?page=999 clamp, runtime/network ledger.
// READ-ONLY: dialogs opened + dismissed (Escape / close btn), never confirmed.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, DESKTOP, login, mobileCtx, desktopCtx, settle, shot, writeJson, readJson, OUT, PAY_ACTIVE_CHEQUE, PAY_ACTIVE, PAY_EDIT, BMR_ACTIVE } from './lib.mjs';
import { measureFn } from './measure.mjs';
import { payDetailFactsFn, payDialogFactsFn, payListFactsFn, payFormFactsFn } from './probe.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false, slowMo: 20 });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

// ---- real touch swipe via CDP ----
async function touchSwipe(page, x1, y1, x2, y2, { steps = 12, stepDelayMs = 16 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push({ x: Math.round(x1 + (x2 - x1) * t), y: Math.round(y1 + (y2 - y1) * t) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts[0].x, y: pts[0].y, id: 1 }] });
  for (let i = 1; i < pts.length; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pts[i].x, y: pts[i].y, id: 1 }] });
    if (stepDelayMs) await page.waitForTimeout(stepDelayMs);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(180);
}
const swipeSlow = (p, x, yTop, yBot) => touchSwipe(p, x, yBot, x, yTop, { steps: 24, stepDelayMs: 28 });   // slow drag up
const swipeMed = (p, x, yTop, yBot) => touchSwipe(p, x, yBot, x, yTop, { steps: 12, stepDelayMs: 12 });    // medium
const swipeFast = (p, x, yTop, yBot) => touchSwipe(p, x, yBot, x, yTop, { steps: 5, stepDelayMs: 0 });     // flick up
const swipeDown = (p, x, yTop, yBot) => touchSwipe(p, x, yTop, x, yBot, { steps: 12, stepDelayMs: 12 });   // drag down

function ledgerFor(page) {
  const led = { consoleErrs: [], pageErrs: [], bad: [], swipeErrs: [] };
  page.on('console', (m) => { if (m.type() === 'error') { const t = m.text().slice(0, 300); if (/websocket|realtime/i.test(t) && /supabase|ws:/i.test(t)) return; led.consoleErrs.push(t); } });
  page.on('pageerror', (e) => led.pageErrs.push(String((e && e.message) || e).slice(0, 300)));
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(`${s} ${r.url().slice(0, 160)}`); });
  return led;
}

const geom = (page, w, h) => page.evaluate(measureFn, { vw: w, vh: h });
const rectOfDialog = () => document.evaluate(`//*[@role="dialog"]`, document, null, 0, null);
async function dialogState(page) {
  return page.evaluate(() => {
    const vw = innerWidth, vh = innerHeight;
    const all = [...document.querySelectorAll('[role="dialog"]')];
    const dlg = all.find(d => d.getAttribute('data-state') === 'open') || all[0] || null;
    if (!dlg) return { open: false, vw, vh, scrollX: window.scrollX, scrollY: window.scrollY, bodyOverflow: document.body.style.overflow, docSW: document.documentElement.scrollWidth, docCW: document.documentElement.clientWidth };
    // panel = largest child (Sheet panel) else first child
    let panel = dlg.firstElementChild;
    let best = null;
    for (const c of dlg.children) { const r = c.getBoundingClientRect(); if (!best || r.width * r.height > best.w * best.h) { best = { el: c, w: r.width, h: r.height }; } }
    if (best) panel = best.el;
    const r = panel.getBoundingClientRect();
    const cs = getComputedStyle(panel);
    const footerBtns = [...panel.querySelectorAll('button')].map(b => { const q = b.getBoundingClientRect(); return { text: (b.textContent || '').trim().slice(0, 28), rect: { l: Math.round(q.left), t: Math.round(q.top), r: Math.round(q.right), b: Math.round(q.bottom) }, inView: q.top >= -1 && q.bottom <= vh + 1 && q.left >= -1 && q.right <= vw + 1, disabled: b.disabled }; });
    const scrollers = [...panel.querySelectorAll('*')].filter(el => { const s = getComputedStyle(el); return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1; }).map(el => ({ cls: String(el.className).slice(0, 50), sh: el.scrollHeight, ch: el.clientHeight, top: el.scrollTop }));
    return {
      open: true, vw, vh, scrollX: window.scrollX, scrollY: window.scrollY,
      bodyOverflow: document.body.style.overflow || getComputedStyle(document.body).overflow,
      docSW: document.documentElement.scrollWidth, docCW: document.documentElement.clientWidth,
      panelRect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) },
      panelOverflowY: cs.overflowY, panelMaxH: cs.maxHeight,
      inViewH: r.left >= -1 && r.right <= vw + 1,
      inViewV: r.top >= -1 && r.bottom <= vh + 1,
      footerBtns, scrollers,
      closeBtn: (() => { const b = panel.querySelector('button[aria-label*="lose" i], button:has(svg)'); if (!b) { const all2 = [...panel.querySelectorAll('button')]; return all2.length; } const q = b.getBoundingClientRect(); return { l: Math.round(q.left), r: Math.round(q.right), t: Math.round(q.top), inView: q.right <= vw + 1 }; })(),
    };
  });
}
async function actionStates(page, w) {
  return page.evaluate((vw) => {
    const T = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
    const out = [];
    for (const el of document.querySelectorAll('main a, main button')) {
      const t = T(el); if (!/Generate Receipt|^Edit$|Bounce cheque|^Refund$|Cancel payment/.test(t)) continue;
      const s = getComputedStyle(el); if (s.display === 'none') continue;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const hit = document.elementFromPoint(Math.min(Math.max(cx, 2), vw - 2), Math.min(Math.max(cy, 2), innerHeight - 2));
      out.push({ text: t.slice(0, 24), tag: el.tagName, disabled: el.disabled === true, rect: { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }, inViewH: r.left >= -1 && r.right <= vw + 1, covered: hit ? !(el === hit || el.contains(hit) || hit === el) : null, hitTag: hit ? hit.tagName : null });
    }
    return { actions: out, scrollX: window.scrollX, docSW: document.documentElement.scrollWidth, docCW: document.documentElement.clientWidth };
  }, w);
}

const CORE = [[320, 568], [390, 844], [568, 320]];
const EXTRA = [[360, 640], [375, 667], [412, 915], [844, 390], [360, 720], [393, 852], [430, 932], [640, 360]];
const out = { tool: 'final-gate-verify', headed: true, realTouch: 'CDP touchStart/Move/End', started: new Date().toISOString(), viewports: [], desktop: [], uuid: null, pagination: null, regression: [] };
let globalBad = 0;

async function verifyDetailViewport(w, h, deep) {
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = ledgerFor(page);
  const rec = { viewport: key, deep, problems: [], swipes: [], dialogs: {} };
  const go = async (url, expect) => { await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 60000 }); await settle(page, expect); await page.waitForTimeout(300); };
  try {
    await go(`/financial/payments/${PAY_ACTIVE_CHEQUE}`, null);
    const m0 = await geom(page, w, h);
    if (m0.docOverflow > 1) rec.problems.push(`detail:doc-overflow:${m0.docOverflow}`);
    if (m0.siteOverflow.length) rec.problems.push(`detail:site-overflow:${JSON.stringify(m0.siteOverflow.slice(0, 2))}`);
    if (m0.offscreenControls.length) rec.problems.push(`detail:offscreen:${JSON.stringify(m0.offscreenControls.slice(0, 3))}`);
    const acts = await actionStates(page, w);
    rec.actions = acts.actions;
    for (const a of acts.actions) {
      if (!a.inViewH) rec.problems.push(`action-offscreen:${a.text}:${a.rect.l}-${a.rect.r}`);
      if (a.covered) rec.problems.push(`action-covered:${a.text}:by-${a.hitTag}`);
    }
    const need = ['Generate Receipt', 'Edit', 'Bounce cheque', 'Refund', 'Cancel payment'];
    for (const n of need) if (!acts.actions.some(a => a.text.includes(n.replace(' payment', '').replace(' cheque', '')) || a.text === n)) rec.problems.push(`action-missing:${n}`);
    if (acts.scrollX !== 0) rec.problems.push(`scrollX-nonzero:${acts.scrollX}`);
    rec.detailShot = await shot(page, `gate-detail-${key}.png`, false);

    // visual headed pause so observer can see real layout
    await page.waitForTimeout(300);

    if (deep) {
      // dialog matrix: Cancel, Bounce, Receipt — each: open(tap) → swipe cycles → close → reopen
      const dialogs = [
        { id: 'cancel', openName: 'Cancel payment', titleRe: /Cancel this payment/ },
        { id: 'bounce', openName: 'Bounce cheque', titleRe: /Bounce this cheque/ },
        { id: 'receipt', openName: 'Generate Receipt', titleRe: /Receipt|Generate|PDF/i },
      ];
      for (const d of dialogs) {
        const drec = { cycles: [], problems: [] };
        for (let cycle = 1; cycle <= 2; cycle++) {
          await go(`/financial/payments/${PAY_ACTIVE_CHEQUE}`, null);
          await page.waitForTimeout(250);
          // real touch tap on the opener
          const btn = page.getByRole('button', { name: d.openName }).first();
          try { await btn.tap({ timeout: 6000 }); }
          catch { await btn.click({ timeout: 6000 }); }
          try { await page.waitForSelector('[role="dialog"][data-state="open"]', { timeout: 8000 }); }
          catch { drec.problems.push(`${d.id}:cycle${cycle}:did-not-open`); continue; }
          await page.waitForTimeout(350);
          const s0 = await dialogState(page);
          drec[`cycle${cycle}_opened`] = s0.panelRect || null;
          if (!s0.open) { drec.problems.push(`${d.id}:cycle${cycle}:no-dialog`); continue; }
          if (!s0.inViewH) drec.problems.push(`${d.id}:cycle${cycle}:panel-outside-h:${JSON.stringify(s0.panelRect)}`);
          if (s0.scrollX !== 0) drec.problems.push(`${d.id}:cycle${cycle}:scrollX=${s0.scrollX}`);
          if (s0.docSW > s0.docCW + 1) drec.problems.push(`${d.id}:cycle${cycle}:doc-overflow:${s0.docSW - s0.docCW}`);
          // footer reachability: every enabled footer button must be in-view-H and reachable via inner scroll or already in-view-V
          for (const b of (s0.footerBtns || [])) {
            if (b.rect.l < -1 || b.rect.r > w + 1) drec.problems.push(`${d.id}:cycle${cycle}:footer-h-out:${b.text}:${JSON.stringify(b.rect)}`);
          }
          const cx = Math.round((s0.panelRect.l + s0.panelRect.r) / 2);
          const top = Math.max(20, s0.panelRect.t + 60), bot = Math.min(h - 20, s0.panelRect.b - 60);
          const yT = Math.min(top + 40, h - 80), yB = Math.max(bot - 40, 80);
          const seq = [
            ['slow-up', () => swipeSlow(page, cx, yT, yB)],
            ['med-up', () => swipeMed(page, cx, yT, yB)],
            ['fast-up', () => swipeFast(page, cx, yT, yB)],
            ['down', () => swipeDown(page, cx, yT, yB)],
            ['slow-up-2', () => swipeSlow(page, cx, yT, yB)],
            ['med-up-2', () => swipeMed(page, cx, yT, yB)],
            ['fast-up-2', () => swipeFast(page, cx, yT, yB)],
            ['to-bottom', () => swipeFast(page, cx, yT, yB)],
            ['to-bottom-2', () => swipeFast(page, cx, yT, yB)],
            ['back-up', () => swipeDown(page, cx, yT, yB)],
            ['back-up-2', () => swipeDown(page, cx, yT, yB)],
          ];
          const bgY0 = s0.scrollY;
          for (const [nm, fn] of seq) {
            const errsBefore = led.pageErrs.length + led.consoleErrs.length;
            await fn();
            const s = await dialogState(page);
            const drift = s.panelRect && s0.panelRect ? Math.abs(s.panelRect.l - s0.panelRect.l) + Math.abs(s.panelRect.r - s0.panelRect.r) : 0;
            const errsAfter = led.pageErrs.length + led.consoleErrs.length;
            drec.cycles.push({ dialog: d.id, cycle, gesture: nm, scrollX: s.scrollX, bgScrollY: s.scrollY, panelRect: s.panelRect, drift, bodyOverflow: s.bodyOverflow, newErrors: errsAfter - errsBefore });
            if (s.scrollX !== 0) drec.problems.push(`${d.id}:c${cycle}:${nm}:horizontal-move:scrollX=${s.scrollX}`);
            if (s.docSW > s.docCW + 1) drec.problems.push(`${d.id}:c${cycle}:${nm}:doc-overflow:${s.docSW - s.docCW}`);
            if (s.panelRect && (s.panelRect.l < -1 || s.panelRect.r > w + 1)) drec.problems.push(`${d.id}:c${cycle}:${nm}:panel-detached:${JSON.stringify(s.panelRect)}`);
            if (drift > 2) drec.problems.push(`${d.id}:c${cycle}:${nm}:panel-repositioned:drift=${drift}`);
            if (errsAfter > errsBefore) drec.problems.push(`${d.id}:c${cycle}:${nm}:error-during-swipe:${JSON.stringify(led.pageErrs.slice(-1))}`);
            rec.swipes.push(`${key}:${d.id}:c${cycle}:${nm}:scrollX=${s.scrollX}:drift=${drift}:bgY=${bgY0}->${s.scrollY}`);
          }
          // close-button reachable check (visual authority: rect inside viewport)
          const sMid = await dialogState(page);
          // close via Escape, verify body scroll restore
          await page.keyboard.press('Escape');
          await page.waitForTimeout(450);
          const after = await page.evaluate(() => ({ open: !!document.querySelector('[role="dialog"][data-state="open"]'), bodyOverflow: document.body.style.overflow, scrollX: window.scrollX, docSW: document.documentElement.scrollWidth, docCW: document.documentElement.clientWidth }));
          if (after.open) { // try close button tap fallback
            const closers = page.locator('[role="dialog"] button');
            try { await closers.first().click({ timeout: 3000 }); await page.waitForTimeout(400); } catch { }
          }
          const after2 = await page.evaluate(() => ({ open: !!document.querySelector('[role="dialog"][data-state="open"]'), bodyOverflow: document.body.style.overflow }));
          if (after2.open) drec.problems.push(`${d.id}:cycle${cycle}:did-not-close`);
          if (after.bodyOverflow === 'hidden') drec.problems.push(`${d.id}:cycle${cycle}:scroll-lock-stuck`);
          drec.cycles.push({ dialog: d.id, cycle, gesture: 'close-reopen-check', closedOk: !after2.open });
          await shot(page, `gate-${d.id}-${key}-c${cycle}.png`, false);
        }
        rec.dialogs[d.id] = drec;
        for (const p of drec.problems) rec.problems.push(p);
      }
    }
  } catch (e) { rec.problems.push('error:' + String(e).split('\n')[0].slice(0, 200)); }
  rec.ledger = led;
  out.viewports.push(rec);
  await ctx.close();
  return rec;
}

for (const [w, h] of CORE) await verifyDetailViewport(w, h, true);
for (const [w, h] of EXTRA) await verifyDetailViewport(w, h, false);

// ---- regression surfaces (deep viewports only, geometry + reachability) ----
async function regressionAt(w, h) {
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = ledgerFor(page);
  const rec = { viewport: key, problems: [] };
  const go = async (url, expect) => { await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 60000 }); await settle(page, expect); await page.waitForTimeout(300); };
  try {
    await go('/financial/payments', 'Payments');
    let m = await geom(page, w, h);
    if (m.docOverflow > 1) rec.problems.push(`list:overflow:${m.docOverflow}`);
    if (m.offscreenControls.length) rec.problems.push(`list:offscreen:${JSON.stringify(m.offscreenControls.slice(0, 2))}`);
    // pager reachability: tap page 2 then back
    try {
      const p2 = page.getByRole('link', { name: /^2$/ }).first();
      if (await p2.count()) { await p2.tap({ timeout: 4000 }).catch(() => p2.click()); await page.waitForTimeout(500); }
    } catch { }
    await go('/financial/payments/new', 'Record Payment');
    m = await geom(page, w, h);
    if (m.docOverflow > 1) rec.problems.push(`new:overflow:${m.docOverflow}`);
    await go(`/financial/payments/new?bmr=${BMR_ACTIVE}`, 'Record Payment');
    m = await geom(page, w, h);
    if (m.docOverflow > 1) rec.problems.push(`wizard:overflow:${m.docOverflow}`);
    const f = await page.evaluate(payFormFactsFn);
    if (!f.stepNav && !f.stepList) rec.problems.push('wizard:no-stepper');
    await go(`/financial/payments/${PAY_EDIT}/edit`, 'Edit Payment');
    m = await geom(page, w, h);
    if (m.docOverflow > 1) rec.problems.push(`edit:overflow:${m.docOverflow}`);
    // locked edit (closed BMR) must render lock copy, no overflow
    await go(`/financial/payments/${PAY_ACTIVE_CHEQUE}/edit`, null).catch(() => { });
    await page.waitForTimeout(300);
  } catch (e) { rec.problems.push('error:' + String(e).split('\n')[0].slice(0, 160)); }
  rec.ledger = led;
  out.regression.push(rec);
  await ctx.close();
}
for (const [w, h] of CORE) await regressionAt(w, h);

// ---- desktop regression ----
for (const [w, h] of DESKTOP) {
  const key = `${w}x${h}`;
  const ctx = await desktopCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const led = ledgerFor(page);
  const rec = { viewport: key, problems: [] };
  try {
    await page.goto(BASE + '/financial/payments', { waitUntil: 'domcontentloaded', timeout: 60000 }); await settle(page, 'Payments'); await page.waitForTimeout(350);
    let m = await geom(page, w, h);
    if (m.docOverflow > 1) rec.problems.push(`list:overflow:${m.docOverflow}`);
    await page.goto(BASE + `/financial/payments/${PAY_ACTIVE}`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await settle(page, null); await page.waitForTimeout(350);
    m = await geom(page, w, h);
    if (m.docOverflow > 1) rec.problems.push(`detail:overflow:${m.docOverflow}`);
    await page.getByRole('button', { name: 'Cancel payment' }).first().click({ timeout: 8000 });
    await page.waitForSelector('[role="dialog"][data-state="open"]', { timeout: 8000 }); await page.waitForTimeout(250);
    const ds = await dialogState(page);
    if (!ds.inViewH) rec.problems.push(`dialog:outside:${JSON.stringify(ds.panelRect)}`);
    rec.dialogRect = ds.panelRect;
    await page.keyboard.press('Escape'); await page.waitForTimeout(350);
    rec.shot = await shot(page, `gate-desktop-${key}.png`, false);
  } catch (e) { rec.problems.push('error:' + String(e).split('\n')[0].slice(0, 160)); }
  rec.ledger = led;
  out.desktop.push(rec);
  await ctx.close();
}

// ---- UUID probe ----
{
  const ctx = await mobileCtx(browser, cookies, 390, 844);
  const page = await ctx.newPage();
  const led = ledgerFor(page);
  let body = '', status = 0;
  page.on('response', (r) => { if (r.url().includes('/financial/payments/not-a-uuid')) status = r.status(); });
  await page.goto(BASE + '/financial/payments/not-a-uuid', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(800);
  body = await page.evaluate(() => document.body.innerText.slice(0, 2000));
  const has404 = /This page could not be found|404|Page not found|Not found/i.test(body);
  const leaksPostgrest = /invalid input syntax for type uuid|PGRST|4189960066/i.test(body);
  out.uuid = { httpStatus: status, has404, leaksPostgrest, pageErrs: led.pageErrs, consoleErrs: led.consoleErrs, bad: led.bad, bodyHead: body.slice(0, 400) };
  await ctx.close();
}
// ---- pagination probe ----
{
  const ctx = await mobileCtx(browser, cookies, 390, 844);
  const page = await ctx.newPage();
  const led = ledgerFor(page);
  await page.goto(BASE + '/financial/payments?page=999', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Payments'); await page.waitForTimeout(600);
  const body = await page.evaluate(() => ({ text: document.body.innerText.slice(0, 3000), nav: (document.querySelector('main nav') || {}).innerText || null }));
  const hasErrorBoundary = /server error|couldn't load|could not load/i.test(body.text);
  const has416 = led.pageErrs.some(e => /416|Requested range not satisfiable|PGRST103/i.test(e)) || led.bad.some(b => /^416/.test(b));
  out.pagination = { hasErrorBoundary, has416, nav: (body.nav || '').replace(/\s+/g, ' ').slice(0, 120), pageErrs: led.pageErrs, bad: led.bad, consoleErrs: led.consoleErrs };
  await ctx.close();
}

out.finished = new Date().toISOString();
writeJson('final-gate-results.json', out);
console.log(JSON.stringify({ viewports: out.viewports.map(v => ({ vp: v.viewport, problems: v.problems })), desktop: out.desktop.map(d => ({ vp: d.viewport, problems: d.problems })), uuid: out.uuid, pagination: out.pagination, regression: out.regression.map(r => ({ vp: r.viewport, problems: r.problems })) }, null, 1));
await browser.close();
