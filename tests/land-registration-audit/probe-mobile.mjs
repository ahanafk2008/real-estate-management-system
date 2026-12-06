// Land Registration mobile probe: geometry, touch targets, containment,
// card/table state, console+page errors. AUDIT-ONLY (no writes).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import {
  login, mobileCtx, desktopCtx, writeJson, shot, BASE, OUT, WIDTHS, TABLET, DESKTOP,
} from './lib.mjs';

// ---------- in-page fact collectors (self-contained for page.evaluate) ----------
function factsFn() {
  const vw = innerWidth, vh = innerHeight;
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 44) : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const main = document.querySelector('main') || document.body;
  const out = { vw, vh, url: location.pathname + location.search };
  out.docOverflow = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const els = [...main.querySelectorAll('a, button, input, select, textarea, [role="button"]')].filter(vis);
  out.targets = els.map((el) => ({ tag: el.tagName, text: T(el), aria: el.getAttribute('aria-label'), rect: R(el) }));
  out.undersized = out.targets
    .filter((t) => (t.tag === 'A' || t.tag === 'BUTTON') && t.rect.h < 44)
    .map((t) => ({ tag: t.tag, text: t.text, aria: t.aria, rect: t.rect }));
  out.offscreen = out.targets.filter((t) => t.rect.l < -1 || t.rect.r > vw + 1).map((t) => ({ tag: t.tag, text: t.text, rect: t.rect }));
  out.innerOverflows = [...main.querySelectorAll('*')]
    .filter((el) => el.scrollWidth - el.clientWidth > 2 && getComputedStyle(el).overflowX === 'visible')
    .slice(0, 8)
    .map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 80), sw: el.scrollWidth, cw: el.clientWidth }));
  out.tables = [...main.querySelectorAll('table')].map((t) => ({ visible: vis(t), rows: t.querySelectorAll('tbody tr').length }));
  const cardUl = main.querySelector('ul.lg\\:hidden');
  if (cardUl) {
    const first = cardUl.querySelector('li');
    out.cards = {
      visible: vis(cardUl),
      count: cardUl.querySelectorAll('li').length,
      firstTargets: first ? [...first.querySelectorAll('a, button')].filter(vis).map((el) => ({ tag: el.tagName, text: T(el), rect: R(el) })) : [],
    };
  } else {
    out.cards = { present: false };
  }
  return out;
}

// BMR ?tab=land-registration: the Registrations card list.
function regTabFactsFn() {
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 44) : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const h = [...document.querySelectorAll('main h2, main h3')].find((x) => (x.textContent || '').trim() === 'Land Registration');
  const out = { foundHeading: !!h };
  let ul = null;
  if (h) {
    let el = h;
    while (el && el !== document.body) {
      const u = el.querySelector('ul');
      if (u) { ul = u; break; }
      el = el.parentElement;
    }
  }
  if (!ul) return out;
  const items = [...ul.querySelectorAll(':scope > li')];
  const first = items[0] || null;
  out.count = items.length;
  out.listVisible = vis(ul);
  out.firstTargets = first
    ? [...first.querySelectorAll('a, button')].filter(vis).map((el) => ({ tag: el.tagName, text: T(el), rect: R(el) }))
    : [];
  out.firstText = first ? T(first).slice(0, 40) : null;
  return out;
}

// Open popover (BMR More menu) geometry.
function menuFactsFn() {
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30) : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const moreBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim().startsWith('More'));
  const pop = moreBtn && moreBtn.parentElement ? moreBtn.parentElement.querySelector('.popover') : null;
  const out = { moreFound: !!moreBtn, popFound: !!pop, open: pop ? pop.getAttribute('data-open') === 'true' : false };
  if (moreBtn) out.moreRect = R(moreBtn);
  if (!pop) return out;
  const r = R(pop);
  const cs = getComputedStyle(pop);
  out.rect = r;
  out.inH = r.l >= -1 && r.r <= innerWidth + 1;
  out.inV = r.t >= -1 && r.b <= innerHeight + 1;
  out.computed = { visibility: cs.visibility, opacity: cs.opacity, pointerEvents: cs.pointerEvents };
  out.style = { left: pop.style.left || null, right: pop.style.right || null, top: pop.style.top || null };
  out.items = [...pop.querySelectorAll('a, button')].map((el) => ({ text: T(el), rect: R(el), vis: vis(el) }));
  return out;
}

// Title-scoped dialog facts (AppShell drawer is a permanently mounted dialog).
function dlgFactsFn(titlePart) {
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30) : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const dialogs = [...document.querySelectorAll('[role="dialog"]')];
  const dlg = dialogs.find((d) => { const h3 = d.querySelector('h3'); return h3 && (h3.textContent || '').includes(titlePart); });
  const out = { dialogCount: dialogs.length, found: !!dlg };
  if (!dlg) return out;
  const panel = dlg.querySelector('.sheet-panel') || dlg.firstElementChild;
  const r = R(panel);
  out.panel = r;
  out.inH = r.l >= -1 && r.r <= innerWidth + 1;
  out.inV = r.t >= -1 && r.b <= innerHeight + 1;
  out.overflowX = Math.max(0, panel.scrollWidth - panel.clientWidth);
  out.btns = [...panel.querySelectorAll('button')].filter(vis).map((b) => ({ text: T(b), rect: R(b) }));
  const fi = panel.querySelector('input[type="file"]');
  out.fileInput = fi ? { rect: R(fi), vis: vis(fi) } : null;
  return out;
}

// Portalled listbox containment (plot-size unit select).
function listboxFactsFn() {
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30) : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const lb = document.querySelector('[role="listbox"]');
  const out = { found: !!lb };
  if (!lb) return out;
  const r = R(lb);
  out.rect = r;
  out.inH = r.l >= -1 && r.r <= innerWidth + 1;
  out.inV = r.t >= -1 && r.b <= innerHeight + 1;
  out.scrollDelta = Math.max(0, lb.scrollHeight - lb.clientHeight);
  out.options = [...lb.querySelectorAll('[role="option"]')].map((o) => ({ text: T(o), rect: R(o) }));
  return out;
}

export { factsFn, regTabFactsFn, menuFactsFn, dlgFactsFn, listboxFactsFn };

// ---------- run ----------
const browser = await chromium.launch();
const results = { ids: null, surfaces: {}, staff: {}, special: {} };
let sink = { c: [], p: [] };
function attach(page) {
  page.on('console', (m) => { if (m.type() === 'error') sink.c.push(m.text().slice(0, 160)); });
  page.on('pageerror', (e) => sink.p.push(String(e).slice(0, 160)));
}
function resetSink() { sink = { c: [], p: [] }; }
function takeErrors() { return { c: sink.c.slice(0, 5), p: sink.p.slice(0, 5) }; }

const staffCookies = await login(browser, false);
{
  const ctx = await mobileCtx(browser, staffCookies, 390);
  const page = await ctx.newPage();
  await page.goto(BASE + '/land-registration', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  await page.waitForTimeout(600);
  const ids = await page.evaluate(() => {
    const hrefs = [...document.querySelectorAll('main a')].map((a) => a.getAttribute('href') || '');
    return {
      reg: (hrefs.find((h) => /^\/land-registration\/[0-9a-f-]{36}$/.test(h)) || '').split('/').pop() || null,
      bmr: (hrefs.find((h) => /^\/bmrs\/[0-9a-f-]{36}$/.test(h)) || '').split('/').pop() || null,
      regLinks: hrefs.filter((h) => /^\/land-registration\/[0-9a-f-]{36}$/.test(h)).length,
    };
  });
  if (!ids.reg || !ids.bmr) throw new Error('id resolution failed: ' + JSON.stringify(ids));
  results.ids = ids;
  fs.writeFileSync(path.join(OUT, '_ids.json'), JSON.stringify(ids));
  await ctx.close();
}
const ids = JSON.parse(fs.readFileSync(path.join(OUT, '_ids.json'), 'utf8'));
const adminCookies = await login(browser, true);

const SURFACES = [
  { key: 'list', url: BASE + '/land-registration' },
  { key: 'detail', url: `${BASE}/land-registration/${ids.reg}` },
  { key: 'new', url: BASE + '/land-registration/new' },
  { key: 'tab', url: `${BASE}/bmrs/${ids.bmr}?tab=land-registration` },
];

for (const w of WIDTHS.concat([TABLET, DESKTOP])) {
  const ctx = w >= TABLET
    ? await desktopCtx(browser, adminCookies, w, w >= DESKTOP ? 800 : 900)
    : await mobileCtx(browser, adminCookies, w);
  const page = await ctx.newPage();
  attach(page);
  for (const s of SURFACES) {
    resetSink();
    await page.goto(s.url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 30000 });
    await page.waitForTimeout(500);
    const facts = await page.evaluate(factsFn);
    if (s.key === 'tab') facts.regTab = await page.evaluate(regTabFactsFn);
    facts.consoleErrors = sink.c.slice(0, 5);
    facts.pageErrors = sink.p.slice(0, 5);
    results.surfaces[`${s.key}-w${w}`] = facts;
    if (w === 320 || w === 390) await shot(page, `${s.key}-${w}.png`);
  }
  await ctx.close();
}

// STAFF spot-checks (Policy B): neutral deed states must render, admin-only
// controls must be absent, and staff touch targets must be to the same bar.
for (const w of [320, 390]) {
  const ctx = await mobileCtx(browser, staffCookies, w);
  const page = await ctx.newPage();
  attach(page);
  resetSink();
  await page.goto(BASE + '/land-registration', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  await page.waitForTimeout(500);
  const list = await page.evaluate(factsFn);
  list.viewDeedLinks = await page.evaluate(() => [...document.querySelectorAll('main a')].filter((a) => /View deed/.test(a.textContent || '')).length);
  list.deedOnFile = await page.evaluate(() => [...document.querySelectorAll('main span')].filter((s) => /^Deed on file$/.test((s.textContent || '').trim())).length);
  list.errors = takeErrors();
  results.staff[`list-w${w}`] = list;
  resetSink();
  await page.goto(`${BASE}/bmrs/${ids.bmr}?tab=land-registration`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  await page.waitForTimeout(500);
  const tab = await page.evaluate(factsFn);
  tab.regTab = await page.evaluate(regTabFactsFn);
  tab.errors = takeErrors();
  results.staff[`tab-w${w}`] = tab;
  await ctx.close();
}

// Special probes at 320/390: unit listbox, More menu, attach-dialog, trigger heights.
try {
for (const w of [320, 390]) {
  const ctx = await mobileCtx(browser, adminCookies, w);
  const page = await ctx.newPage();
  attach(page);

  // A) /new — plot-size unit listbox + trigger height.
  resetSink();
  await page.goto(BASE + '/land-registration/new', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  await page.waitForTimeout(500);
  const trig = page.locator('main button[aria-haspopup="listbox"]').first();
  results.special[`new-trigger-${w}`] = await trig.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; });
  await trig.click();
  await page.waitForTimeout(400);
  results.special[`new-listbox-${w}`] = await page.evaluate(listboxFactsFn);
  await shot(page, `new-listbox-${w}.png`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  results.special[`new-listbox-closed-${w}`] = await page.evaluate(() => !document.querySelector('[role="listbox"]'));
  results.special[`new-errors-${w}`] = takeErrors();

  // B) BMR tab — More menu: inert while closed, clamped while open.
  resetSink();
  await page.goto(`${BASE}/bmrs/${ids.bmr}?tab=land-registration`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  await page.waitForTimeout(500);
  results.special[`menu-closed-${w}`] = await page.evaluate(menuFactsFn);
  const more = page.locator('main button:visible').filter({ hasText: /^More$/ }).first();
  await more.click();
  await page.waitForTimeout(400);
  results.special[`menu-open-${w}`] = await page.evaluate(menuFactsFn);
  await shot(page, `menu-open-${w}.png`);
  await page.mouse.click(4, 4);
  await page.waitForTimeout(400);
  results.special[`menu-closed-again-${w}`] = await page.evaluate(menuFactsFn);
  results.special[`menu-errors-${w}`] = takeErrors();

  // C) detail — attach/replace deed dialog (ADMIN only).
  resetSink();
  await page.goto(`${BASE}/land-registration/${ids.reg}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  await page.waitForTimeout(500);
  const attachBtn = page.locator('main button:visible').filter({ hasText: /Attach deed|Replace deed/ }).first();
  if (await attachBtn.count()) {
    results.special[`attach-btn-${w}`] = await attachBtn.evaluate((el) => { const r = el.getBoundingClientRect(); return { text: (el.textContent || '').trim(), w: Math.round(r.width), h: Math.round(r.height) }; });
    await attachBtn.click();
    await page.waitForTimeout(500);
    results.special[`attach-dialog-${w}`] = await page.evaluate(dlgFactsFn, 'deed document');
    await shot(page, `attach-dialog-${w}.png`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    results.special[`attach-closed-${w}`] = await page.evaluate(() => ![...document.querySelectorAll('[role="dialog"]')].some((d) => { const h = d.querySelector('h3'); return h && /deed document/i.test(h.textContent || ''); }));
  } else {
    results.special[`attach-btn-${w}`] = null;
  }
  results.special[`attach-errors-${w}`] = takeErrors();
  await ctx.close();
}
} catch (e) {
  results.specialError = String(e).slice(0, 300);
}

writeJson('probe-mobile-results.json', results);
await browser.close();
console.log('PROBE DONE ' + JSON.stringify({ ids: results.ids, surfaces: Object.keys(results.surfaces).length, staff: Object.keys(results.staff).length, special: Object.keys(results.special).length }));




