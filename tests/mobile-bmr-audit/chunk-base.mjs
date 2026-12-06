// STAGE 1 chunk runner: tests a slice of the 28 viewports for /bmrs base layout.
// Usage: node chunk-base.mjs <chunkIndex> <chunkSize>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, ALL, mobileCtx, settle, writeJson, shot, OUT } from './lib.mjs';
import { measureFn } from './measure.mjs';

const idx = Number(process.argv[2] || 0);
const size = Number(process.argv[3] || 4);
const slice = ALL.slice(idx * size, idx * size + size);
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, 'auth-cookies.json'), 'utf8'));
const prev = fs.existsSync(path.join(OUT, 'stage1-base.json'))
  ? JSON.parse(fs.readFileSync(path.join(OUT, 'stage1-base.json'), 'utf8')) : {};

const browser = await chromium.launch();
const out = {};
for (const [w, h] of slice) {
  const key = `${w}x${h}`;
  const rec = { viewport: key, orientation: h > w ? 'portrait' : 'landscape' };
  const ctx = await mobileCtx(browser, cookies, w, h);
  const page = await ctx.newPage();
  try {
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 45000 });
    rec.rendered = await settle(page, 'BMR Accounts', 25000);
    rec.h1 = await page.evaluate(() => (document.querySelector('main h1') || {}).textContent || null);
    rec.cards = await page.evaluate(() => document.querySelectorAll('main ul > li').length);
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
      return { scrollHeight: de.scrollHeight, scrollTop: Math.round(de.scrollTop), innerHeight: window.innerHeight, atBottom: de.scrollHeight - (de.scrollTop + window.innerHeight) <= 2, lastOpenHit: hit, lastOpenRect: rect };
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    const p = [];
    if (!rec.rendered) p.push('not-rendered');
    if (rec.m.docOverflow > 1) p.push('doc-overflow:' + rec.m.docOverflow);
    if (rec.m.siteOverflow.length) p.push('site-overflow:' + rec.m.siteOverflow.length);
    if (rec.m.offscreenControls.length) p.push('offscreen-controls:' + rec.m.offscreenControls.length);
    if (rec.m.clippedText.length) p.push('clipped-text:' + rec.m.clippedText.length);
    if (rec.m.clippedControls.length) p.push('clipped-controls:' + rec.m.clippedControls.length);
    if (rec.m.h1UnderHeader) p.push('h1-under-header');
    if (!rec.scroll.atBottom) p.push('cannot-reach-bottom');
    if (rec.scroll.lastOpenHit && rec.scroll.lastOpenHit !== 'self') p.push('last-action-covered:' + rec.scroll.lastOpenHit);
    rec.problems = p;
    if (p.length) { try { rec.screenshot = await shot(page, `s1-base-${key}.png`); } catch (e) { rec.shotErr = String(e).slice(0, 80); } }
  } catch (e) { rec.error = String(e).slice(0, 200); rec.problems = ['error:' + rec.error]; }
  out[key] = rec;
  await ctx.close();
}
await browser.close();
Object.assign(prev, out);
writeJson('stage1-base.json', prev);
console.log(JSON.stringify({ chunk: idx, ran: Object.keys(out), done: Object.keys(prev).length, probs: Object.values(out).filter((r) => (r.problems || []).length).map((r) => ({ vp: r.viewport, problems: r.problems })) }));
