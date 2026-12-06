// Repro 480x854 unpaid (consistent sweep failure).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT } from './lib.mjs';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const HEADLESS = process.env.HEADLESS !== '0';
const browser = await chromium.launch({ headless: HEADLESS });
let cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
const ctx = await mobileCtx(browser, cookies, 480, 854);
const page = await ctx.newPage();
await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(800);
const info = await page.evaluate(() => {
  const as = [...document.querySelectorAll('main a[href*="paymentState=UNPAID"]')].map((a) => {
    const r = a.getBoundingClientRect();
    return { href: a.getAttribute('href'), rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }, text: a.textContent.trim() };
  });
  return as;
});
console.log('UNPAID_LINKS ' + JSON.stringify(info));
const u = page.locator('main a[href*="paymentState=UNPAID"]').first();
console.log('visible ' + await u.isVisible());
await u.scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
await u.click({ timeout: 10000 });
await settle(page, 'Installments');
await page.waitForTimeout(1500);
console.log('after click ' + page.url());
await ctx.close();
await browser.close();
