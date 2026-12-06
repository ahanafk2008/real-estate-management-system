import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const OUT = path.join('e:\\real-estate-management-system', 'tests', 'mobile-dev-charges-audit');
const BASE = 'http://localhost:3000';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';
const BMR = JSON.parse(fs.readFileSync(path.join(OUT, '_bmr.json'), 'utf8')).bmrId;
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, '_cookies.json'), 'utf8'));
const browser = await chromium.launch({ headless: true });
for (const w of [320, 390, 440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA, locale: 'en-US' });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  await page.goto(BASE + '/bmrs/' + BMR + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2200);
  await page.locator('button[aria-label="BMR section"]').click({ timeout: 10000 });
  await page.waitForTimeout(800);
  const dd = await page.evaluate(() => {
    const list = document.querySelector('[role="listbox"]');
    if (!list) return { open: false };
    const r = list.getBoundingClientRect();
    return { open: true, vw: window.innerWidth, vh: window.innerHeight, rect: { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width) }, options: list.querySelectorAll('[role="option"]').length, inH: r.left >= -1 && r.right <= window.innerWidth + 1, inV: r.top >= -1 && r.bottom <= window.innerHeight + 1 };
  });
  console.log(w + ' DROPDOWN=' + JSON.stringify(dd));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await ctx.close();
}
await browser.close();
