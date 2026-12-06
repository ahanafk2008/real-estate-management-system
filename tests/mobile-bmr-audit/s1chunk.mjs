// Chunk runner: node s1chunk.mjs <startIdx> <endIdxExclusive>
// Appends base results. Reuses saved auth cookies to avoid repeated logins.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, PORTRAIT, LANDSCAPE, login, mobileCtx, settle, writeJson, shot, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';

const start = parseInt(process.argv[2] || '0', 10);
const end = parseInt(process.argv[3] || String(ALL.length), 10);
const COOKIE_FILE = path.join(OUT, '_cookies.json');

const browser = await chromium.launch();
let cookies;
if (fs.existsSync(COOKIE_FILE)) {
  cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
} else {
  cookies = await login(browser);
  fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies));
}

let results = { stage: 1, route: '/bmrs', base: {}, deep: {}, problems: [] };
const RF = path.join(OUT, 'stage1-results.json');
if (fs.existsSync(RF)) {
  try { results = JSON.parse(fs.readFileSync(RF, 'utf8')); } catch {}
  results.problems = results.problems || [];
  results.base = results.base || {};
  results.deep = results.deep || {};
}

for (let i = start; i < Math.min(end, ALL.length); i++) {
  const [w, h] = ALL[i];
  const ctx = await mobileCtx(browser, cookies, w, h);
  const rec = { viewport: `${w}x${h}`, orientation: h > w ? 'portrait' : 'landscape' };
  const page = await ctx.newPage();
  try {
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
    rec.rendered = await settle(page, 'BMR Accounts', 25000);
    rec.h1 = await page.evaluate(() => (document.querySelector('main h1') || {}).textContent || null);
    rec.mobileCards = await page.evaluate(() => document.querySelectorAll('main ul > li').length);
    rec.tableVisible = await page.evaluate(() => {
      const t = document.querySelector('main table');
      return t && t.closest('div') ? getComputedStyle(t.closest('div')).display !== 'none' : false;
    });
    rec.m = await page.evaluate(measureFn, { vw: w, vh: h });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    rec.scroll = await page.evaluate(() => {
      const de = document.documentElement;
      const opens = [...document.querySelectorAll('main ul li a')].filter((a) => a.textContent.trim().startsWith('Open'));
      const last = opens[opens.length - 1] || null;
      let hit = null, rect = null;
      if (last) {
        const r = last.getBoundingClientRect();
        rect = { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) };
        const cx = Math.min(Math.max(r.left + r.width / 2, 1), window.innerWidth - 1);
        const cy = Math.min(Math.max(r.top + r.height / 2, 1), window.innerHeight - 1);
        const top = document.elementFromPoint(cx, cy);
        hit = top ? (top === last || last.contains(top) || top.contains(last) ? 'self' : top.tagName + '.' + String(top.className).slice(0, 40)) : 'none';
      }
      return {
        scrollHeight: de.scrollHeight, scrollTop: Math.round(de.scrollTop), innerHeight: window.innerHeight,
        atBottom: de.scrollHeight - (de.scrollTop + window.innerHeight) <= 2,
        lastOpenHit: hit, lastOpenRect: rect
      };
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);
    const p = [];
    if (!rec.rendered) p.push('not-rendered');
    if (rec.m.docOverflow > 1) p.push('doc-overflow:' + rec.m.docOverflow);
    if (rec.m.siteOverflow.length) p.push('site-overflow:' + rec.m.siteOverflow.length);
    if (rec.m.offscreenControls.length) p.push('offscreen-controls:' + rec.m.offscreenControls.length);
    if (rec.m.clippedText.length) p.push('clipped-text:' + rec.m.clippedText.length);
    if (rec.m.clippedControls.length) p.push('clipped-controls:' + rec.m.clippedControls.length);
    if (rec.m.h1UnderHeader) p.push('h1-under-header');
    if (!rec.scroll.atBottom) p.push('cannot-reach-bottom');
    if (rec.scroll.lastOpenHit && rec.scroll.lastOpenHit !== 'self') p.push('last-action-covered-by:' + rec.scroll.lastOpenHit);
    rec.problems = p;
    if (p.length) {
      rec.screenshot = await shot(page, `s1-base-${w}x${h}.png`);
      results.problems.push({ viewport: rec.viewport, area: 'list-base', problems: p, m: { doc: rec.m.docOverflow, site: rec.m.siteOverflow.slice(0,3), off: rec.m.offscreenControls.slice(0,4), clip: rec.m.clippedText.slice(0,3) }, scroll: rec.scroll });
    }
  } catch (e) {
    rec.error = String(e).slice(0, 300);
    results.problems.push({ viewport: rec.viewport, area: 'list-base', problems: ['error:' + rec.error] });
  }
  results.base[`${w}x${h}`] = rec;
  await ctx.close();
}
results.generatedAt = new Date().toISOString();
writeJson('stage1-results.json', results);
console.log(JSON.stringify({ chunk: [start, end], ran: Object.keys(results.base).length, chunkProblems: results.problems.length }));
await browser.close();
