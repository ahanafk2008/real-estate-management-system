// 480x854 touchscreen tap vs mouse click.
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
// Touchscreen tap
try {
  await page.touchscreen.tap(356, 336);
  await page.waitForTimeout(2000);
  console.log('after touchscreen.tap ' + page.url());
} catch (e) { console.log('tap err ' + String(e).slice(0, 150)); }
await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(800);
// Playwright click with trial
const u = page.locator('main a[href*="paymentState=UNPAID"]').first();
try {
  await u.click({ timeout: 8000, trial: true });
  console.log('trial ok');
} catch (e) { console.log('trial err ' + String(e).split('\n')[0].slice(0, 200)); }
await u.click({ timeout: 10000 });
await page.waitForTimeout(2000);
console.log('after locator click ' + page.url());
await ctx.close();
await browser.close();
