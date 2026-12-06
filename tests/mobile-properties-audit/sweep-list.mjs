// Properties LIST sweep — 28 exact viewports, headed mobile Chromium.
// Surfaces: grid view, list view, status filter, search hit, search miss (empty
// state), page 2 (pagination). Read-only.
// usage: node sweep-list.mjs <fromIdx> <toIdxExclusive>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, login, mobileCtx, settle, shot, writeJson, readJson, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';

const from = parseInt(process.argv[2] || '0', 10);
const to = parseInt(process.argv[3] || String(ALL.length), 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');

const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else {
  cookies = await login(browser);
  fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies));
}

const results = readJson('sweep-list-results.json', { stage: 'list', base: {}, problems: [], generatedAt: null });
results.problems = results.problems || [];
// Drop stale entries for the viewports this chunk is about to (re)run so old
// detector artifacts don't survive a re-run.
const rerunKeys = new Set();
for (let i = from; i < Math.min(to, ALL.length); i++) rerunKeys.add(`${ALL[i][0]}x${ALL[i][1]}`);
results.problems = results.problems.filter((p) => !rerunKeys.has(p.viewport));

const FULLPAGE_FOR = new Set(['320x568', '360x800', '375x812', '390x844', '412x915', '430x932', '480x960', '540x960', '568x320', '932x430']);

// Geometry/visibility facts beyond measureFn: sticky overlap + reachability of key controls.
function factsFn() {
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => {
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const hit = (el) => {
    if (!el) return 'missing';
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cx > vw || cy < 0 || cy > vh) return 'offscreen';
    const top = document.elementFromPoint(Math.min(Math.max(cx, 1), vw - 1), Math.min(Math.max(cy, 1), vh - 1));
    if (!top) return 'none';
    return el === top || el.contains(top) || top.contains(el) ? 'self' : `${top.tagName}.${String(top.className).slice(0, 30)}`;
  };
  const out = { vw, vh, scrollH: document.documentElement.scrollHeight };
  out.header = (() => { const h = document.querySelector('header'); return h ? rectOf(h) : null; })();
  const sb = document.querySelector('main search input');
  out.searchBox = sb ? rectOf(sb) : null;
  out.chips = [...document.querySelectorAll('main a')].filter((a) => /^(All|Available|Booked|Sold)$/.test(a.textContent.trim())).map((a) => ({ label: a.textContent.trim(), rect: rectOf(a) }));
  out.viewToggle = [...document.querySelectorAll('main a')].filter((a) => /^(Grid|List)$/.test(a.textContent.trim())).map((a) => ({ label: a.textContent.trim(), pressed: a.getAttribute('aria-pressed'), rect: rectOf(a) }));
  out.subtitle = (() => { const ps = [...document.querySelectorAll('main p')]; const p = ps.find((x) => /plots? across/.test(x.textContent)); return p ? p.textContent.trim() : (ps[0] ? ps[0].textContent.trim() : null); })();
  out.emptyState = /No properties found/.test(document.querySelector('main')?.innerText || '');
  out.paginationText = (() => { const nav = document.querySelector('main nav'); return nav ? nav.innerText.replace(/\s+/g, ' ').trim().slice(0, 120) : null; })();
  const pageLink = (re) => {
    const a = [...document.querySelectorAll('main nav a')].find((x) => re.test(x.textContent.trim()));
    if (!a) return null;
    const r = rectOf(a);
    const inView = r.t >= -1 && r.b <= vh + 1;
    return { rect: r, inViewport: inView, hit: inView ? hit(a) : 'offscreen' };
  };
  out.paginationNext = pageLink(/^Next$/);
  out.paginationPrev = pageLink(/^(Prev|Previous)$/);
  out.cards = document.querySelectorAll('main a[href^="/properties/"]:not([href="/properties/new"])').length;

  out.cardRows = document.querySelectorAll('main ul > li').length;
  out.tableVisible = (() => { const t = document.querySelector('main table'); if (!t) return false; const w = t.closest('div'); return !!(w && getComputedStyle(w).display !== 'none' && t.getBoundingClientRect().height > 0); })();
  out.gridCols = (() => { const g = document.querySelector('main .grid'); return g ? getComputedStyle(g).gridTemplateColumns : null; })();
  out.statusPills = [...document.querySelectorAll('main span, main div')].filter((el) => el.children.length <= 2 && /^(Available|Booked|Sold)$/.test(el.textContent.trim())).map((el) => el.textContent.trim());
  out.h1 = (document.querySelector('main h1') || {}).textContent || null;
  out.h1Rect = (() => { const h = document.querySelector('main h1'); return h ? rectOf(h) : null; })();
  out.smallestControls = [...document.querySelectorAll('main a, main button')].filter(vis).map((el) => ({ t: el.textContent.replace(/\s+/g, ' ').trim().slice(0, 20), ...rectOf(el) })).filter((b) => b.h < 44 && b.w > 0).sort((a, b) => a.h - b.h).slice(0, 6);
  return out;
}


// Reachability after scrolling to the very bottom (last card action + pagination).
function bottomFn() {
  const vw = innerWidth, vh = innerHeight;
  const hit = (el) => {
    if (!el) return 'missing';
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cx > vw || cy < 0 || cy > vh) return 'offscreen';
    const top = document.elementFromPoint(Math.min(Math.max(cx, 1), vw - 1), Math.min(Math.max(cy, 1), vh - 1));
    if (!top) return 'none';
    return el === top || el.contains(top) || top.contains(el) ? 'self' : `${top.tagName}.${String(top.className).slice(0, 30)}`;
  };
  const opens = [...document.querySelectorAll('main a')].filter((a) => /^Open$/.test(a.textContent.trim()));
  const last = opens[opens.length - 1] || null;
  const lastCardLink = [...document.querySelectorAll('main a[href^="/properties/"]')].pop() || null;
  const de = document.documentElement;
  // Pagination reachability AFTER scrolling to the very bottom (links are in view there).
  const pagLinks = [...document.querySelectorAll('main nav a')];
  const pagHitOf = (re) => {
    const a = pagLinks.find((x) => re.test(x.textContent.trim()));
    if (!a) return null;
    const r = a.getBoundingClientRect();
    const inView = r.top >= -1 && r.bottom <= vh + 1;
    return { rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }, inViewport: inView, hit: inView ? hit(a) : 'offscreen' };
  };
  return {
    atBottom: de.scrollHeight - Math.round(de.scrollTop) - vh <= 2,
    scrollH: de.scrollHeight, scrollTop: Math.round(de.scrollTop), vh,
    lastOpenHit: last ? hit(last) : 'none',
    lastOpenRect: last ? (() => { const r = last.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom) }; })() : null,
    lastCardHit: lastCardLink ? hit(lastCardLink) : 'none',
    footerGap: last ? Math.round(vh - last.getBoundingClientRect().bottom) : null,
    pagNext: pagHitOf(/^Next$/),
    pagPrev: pagHitOf(/^(Prev|Previous)$/),
  };
}

function problemsOf(surface, name) {
  const p = [];
  const f = surface.facts, m = surface.m;
  if (m.docOverflow > 1) p.push(`${name}:doc-overflow:${m.docOverflow}`);
  if (m.siteOverflow.length) p.push(`${name}:site-overflow:${JSON.stringify(m.siteOverflow.slice(0, 3))}`);
  if (m.offscreenControls.length) p.push(`${name}:offscreen-controls:${JSON.stringify(m.offscreenControls.slice(0, 4))}`);
  if (m.clippedControls.length) p.push(`${name}:clipped-controls:${JSON.stringify(m.clippedControls.slice(0, 3))}`);
  if (m.h1UnderHeader) p.push(`${name}:h1-under-header`);
  if (f.header && f.h1Rect && f.h1Rect.t < f.header.b) p.push(`${name}:h1-behind-sticky-header`);
  // Pagination: only flag a miss when the link was actually inside the viewport
  // at measurement time (top of page => offscreen is expected, checked at bottom).
  for (const [k, v] of [['next', f.paginationNext], ['prev', f.paginationPrev]]) {
    if (v && v.inViewport && v.hit !== 'self') p.push(`${name}:pagination-${k}-hit=${v.hit} rect=${JSON.stringify(v.rect)}`);
  }
  return p;
}

// Bottom-of-page reachability: pagination must be operable once scrolled into view.
function bottomProblems(bottom, name) {
  const p = [];
  if (!bottom) return p;
  if (bottom.atBottom === false) p.push(`${name}:cant-reach-bottom`);
  for (const [k, v] of [['next', bottom.pagNext], ['prev', bottom.pagPrev]]) {
    if (v && v.inViewport && v.hit !== 'self') p.push(`${name}:bottom-pagination-${k}-hit=${v.hit} rect=${JSON.stringify(v.rect)}`);
  }
  if (bottom.lastCardHit && bottom.lastCardHit !== 'self' && bottom.lastCardHit !== 'offscreen') p.push(`${name}:bottom-lastcard-hit=${bottom.lastCardHit}`);
  return p;
}

let ran = 0;
for (let i = from; i < Math.min(to, ALL.length); i++) {
  const [w, h] = ALL[i];
  const key = `${w}x${h}`;
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape', problems: [] };
  try {
    // ---------- grid view ----------
    await page.goto(BASE + '/properties', { waitUntil: 'domcontentloaded', timeout: 60000 });
    rec.grid = {};
    rec.grid.rendered = await settle(page, 'Properties');
    rec.grid.facts = await page.evaluate(factsFn);
    rec.grid.m = await page.evaluate(measureFn, { vw: w, vh: h });
    rec.grid.screenshot = await shot(page, `list-grid-${key}.png`, false);
    if (FULLPAGE_FOR.has(key)) rec.grid.screenshotFull = await shot(page, `list-grid-${key}-full.png`, true);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(250);
    rec.grid.bottom = await page.evaluate(bottomFn);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(120);
    for (const p of problemsOf(rec.grid, 'grid')) rec.problems.push(p);
    for (const p of bottomProblems(rec.grid.bottom, 'grid')) rec.problems.push(p);

    // ---------- list view ----------
    await page.goto(BASE + '/properties?view=list', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    rec.list = { facts: await page.evaluate(factsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    rec.list.screenshot = await shot(page, `list-view-${key}.png`, false);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(250);
    rec.list.bottom = await page.evaluate(bottomFn);
    await page.evaluate(() => window.scrollTo(0, 0));
    for (const p of problemsOf(rec.list, 'list')) rec.problems.push(p);
    for (const p of bottomProblems(rec.list.bottom, 'list')) rec.problems.push(p);

    // ---------- filter (Booked) ----------
    await page.goto(BASE + '/properties?status=BOOKED', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    rec.filter = { facts: await page.evaluate(factsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    const badPills = rec.filter.facts.statusPills.filter((s) => s !== 'Booked');
    if (badPills.length) rec.problems.push(`filter:non-booked-pills:${badPills.slice(0, 3).join(',')}`);
    if (!/^28 plots across/.test(rec.filter.facts.subtitle || '')) rec.problems.push(`filter:unexpected-subtitle:${rec.filter.facts.subtitle}`);
    for (const p of problemsOf(rec.filter, 'filter')) rec.problems.push(p);

    // ---------- search hit ----------
    await page.goto(BASE + '/properties?q=DEMO-112', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    rec.searchHit = { facts: await page.evaluate(factsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (rec.searchHit.facts.cards !== 1) rec.problems.push(`search:hit-count=${rec.searchHit.facts.cards}`);
    for (const p of problemsOf(rec.searchHit, 'searchHit')) rec.problems.push(p);
    rec.searchHit.screenshot = await shot(page, `search-hit-${key}.png`, false);

    // ---------- search miss ----------
    await page.goto(BASE + '/properties?q=zzz-no-such-plot', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    rec.searchMiss = { facts: await page.evaluate(factsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (!rec.searchMiss.facts.emptyState) rec.problems.push('search:empty-state-missing');
    if (rec.searchMiss.facts.paginationText) rec.problems.push(`search:empty-state-pagination-present:${rec.searchMiss.facts.paginationText.slice(0, 40)}`);
    for (const p of problemsOf(rec.searchMiss, 'searchMiss')) rec.problems.push(p);

    // ---------- page 2 ----------
    await page.goto(BASE + '/properties?page=2', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await settle(page, 'Properties');
    rec.page2 = { facts: await page.evaluate(factsFn), m: await page.evaluate(measureFn, { vw: w, vh: h }) };
    if (rec.page2.facts.cards !== 40) rec.problems.push(`page2:card-count=${rec.page2.facts.cards}`);
    for (const p of problemsOf(rec.page2, 'page2')) rec.problems.push(p);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(250);
    rec.page2.bottom = await page.evaluate(bottomFn);
    for (const p of bottomProblems(rec.page2.bottom, 'page2')) rec.problems.push(p);
    rec.page2.screenshot = await shot(page, `page2-${key}.png`, false);
  } catch (e) {
    rec.problems.push('error:' + String(e).slice(0, 200));
  }
  await ctx.close();
  results.base[key] = rec;
  if (rec.problems.length) results.problems.push({ viewport: key, orientation: rec.orientation, problems: rec.problems });
  ran++;
}

results.generatedAt = new Date().toISOString();
writeJson('sweep-list-results.json', results);
console.log(JSON.stringify({ chunk: [from, to], ran, stored: Object.keys(results.base).length, problems: results.problems.length }));
await browser.close();

