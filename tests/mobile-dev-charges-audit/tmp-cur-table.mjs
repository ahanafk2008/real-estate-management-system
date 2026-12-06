import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const OUT = path.join('e:\\real-estate-management-system', 'tests', 'mobile-dev-charges-audit');
const BASE = 'http://localhost:3000';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';
const BMR = JSON.parse(fs.readFileSync(path.join(OUT, '_bmr.json'), 'utf8')).bmrId;
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, '_cookies.json'), 'utf8'));
const browser = await chromium.launch({ headless: true });
const w = 320;
const h = 568;
const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA, locale: 'en-US' });
await ctx.addCookies(cookies);
const page = await ctx.newPage();
await page.goto(BASE + '/bmrs/' + BMR + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(2200);
const probe = await page.evaluate(() => {
  const de = document.documentElement;
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width) }; };
  const dev = [...document.querySelectorAll('main table')].find((t) => /Label/.test(t.textContent || ''));
  const wrap = dev ? dev.closest('.overflow-x-auto') : null;
  const sticky = [...document.querySelectorAll('body *')].map((el) => ({ el, s: getComputedStyle(el) })).filter((x) => x.s.position === 'sticky' || x.s.position === 'fixed').map((x) => ({ tag: x.el.tagName, cls: String(x.el.className).slice(0, 60), rect: R(x.el), pos: x.s.position, z: x.s.zIndex }));
  // scroll the dev table wrapper fully right: does anything leak past the viewport?
  if (wrap) wrap.scrollLeft = wrap.scrollWidth;
  return { deW: de.scrollWidth, deC: de.clientWidth, wrapRect: wrap ? R(wrap) : null, wrapScroll: wrap ? { sl: wrap.scrollLeft, sw: wrap.scrollWidth, cw: wrap.clientWidth } : null, sticky, thCount: dev ? dev.querySelectorAll('thead th').length : 0 };
});
console.log(JSON.stringify(probe, null, 1));
// full-page screenshot to eyeball the table region
await page.evaluate(() => { const dev = [...document.querySelectorAll('main table')].find((t) => /Label/.test(t.textContent || '')); const wrap = dev ? dev.closest('.overflow-x-auto') : null; if (wrap) wrap.scrollLeft = 0; });
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(OUT, 'tmp-cur-base-320.png') });
await ctx.close();
await browser.close();
