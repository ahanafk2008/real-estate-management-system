import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const OUT = path.join('e:\\real-estate-management-system', 'tests', 'mobile-dev-charges-audit');
const BASE = 'http://localhost:3000';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';
const BMR = JSON.parse(fs.readFileSync(path.join(OUT, '_bmr.json'), 'utf8')).bmrId;
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, '_cookies.json'), 'utf8'));
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA, locale: 'en-US' });
await ctx.addCookies(cookies);
const page = await ctx.newPage();
await page.goto(BASE + '/bmrs/' + BMR + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(2200);
const probe = await page.evaluate(() => {
  const pops = [...document.querySelectorAll('.popover')].map((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return { cls: String(el.className).slice(0, 140), text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120), rect: { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }, display: s.display, visibility: s.visibility, opacity: s.opacity, ariaHidden: el.getAttribute('aria-hidden'), dataOpen: el.getAttribute('data-open') };
  });
  const dev = [...document.querySelectorAll('main table')].find((t) => /Label/.test(t.textContent || ''));
  const heads = dev ? [...dev.querySelectorAll('thead th')].map((th) => th.textContent.trim()) : [];
  const firstRow = dev ? [...dev.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim().slice(0, 30))) : [];
  return { pops, heads, firstRow };
});
console.log(JSON.stringify(probe, null, 1));
await ctx.close();
await browser.close();
