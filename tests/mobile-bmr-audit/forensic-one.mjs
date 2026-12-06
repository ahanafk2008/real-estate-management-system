// Forensic drill into one failing viewport/tab: full geometry + CSS + screenshot.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, mobileCtx, settle, shot, OUT } from './lib.mjs';
import { measureFn, cssEvidenceFn } from './measure.mjs';
const [W, H] = (process.argv[2] || '320x568').split('x').map(Number);
const TAB = process.argv[3] || 'overview';
const ID = 'a445b298-fa85-4e1b-8e1a-8c808bfe55a6';
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, 'auth-cookies.json'), 'utf8'));
const browser = await chromium.launch();
const ctx = await mobileCtx(browser, cookies, W, H);
const page = await ctx.newPage();
await page.goto(`${BASE}/bmrs/${ID}?tab=${TAB}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
await settle(page, null, 25000);
const m = await page.evaluate(measureFn, { vw: W, vh: H });
console.log('MEASURE ' + JSON.stringify({ doc: m.docOverflow, site: m.siteOverflow, off: m.offscreenControls, clippedC: m.clippedControls, scrolled: m.scrolledContainers, fixed: m.fixedSticky }, null, 1));
// full innerHTML structure of the top action area + tabs strip
const dom = await page.evaluate(() => {
  const top = document.querySelector('main > div');
  const strip = [...document.querySelectorAll('main nav, main [role=\"tablist\"], main ul.flex, main div.flex')].slice(0, 6).map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 120), rect: (() => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width) }; })(), kids: el.children.length, text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160) }));
  return { strip, bodyW: document.documentElement.clientWidth, scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth };
});
console.log('DOM ' + JSON.stringify(dom, null, 1));
for (const sel of ['main > div > div:first-child', 'main nav', 'main div.flex']) {
  const ev = await page.evaluate(cssEvidenceFn, sel).catch((e) => ({ err: String(e).slice(0, 80) }));
  console.log('CSS ' + sel + ' ' + JSON.stringify(ev).slice(0, 1500));
}
await shot(page, `forensic-${W}x${H}-${TAB}.png`);
await shot(page, `forensic-${W}x${H}-${TAB}-full.png`);
await browser.close();
console.log('shots saved');
