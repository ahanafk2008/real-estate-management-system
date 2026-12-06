// Direct evaluate click vs Playwright click.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT } from './lib.mjs';
const COOKIE_FILE = path.join(OUT, '_cookies.json');
const HEADLESS = process.env.HEADLESS !== '0';
const browser = await chromium.launch({ headless: HEADLESS });
let cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
const ctx = await mobileCtx(browser, cookies, 390, 844);
const page = await ctx.newPage();
page.on('response', (r) => { if (r.url().includes('installments') && r.status() >= 300 && r.status() < 400) console.log('REDIRECT ' + r.status() + ' ' + r.url().slice(0, 120)); });
await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(600);
// Evaluate click
await page.evaluate(() => {
  const a = [...document.querySelectorAll('main a')].find((x) => x.textContent.trim() === 'Unpaid');
  console.log('href=' + a.getAttribute('href'));
  a.click();
});
await page.waitForTimeout(2000);
console.log('AFTER EVAL CLICK ' + page.url());
await page.goto(BASE + '/financial/installments', { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(600);
// Check Next.js Link behavior: get href prop
const href = await page.evaluate(() => [...document.querySelectorAll('main a')].find((x) => x.textContent.trim() === 'Unpaid').getAttribute('href'));
console.log('HREF ' + href);
await page.goto(BASE + href, { waitUntil: 'domcontentloaded', timeout: 60000 });
await settle(page, 'Installments');
await page.waitForTimeout(800);
console.log('AFTER GOTO HREF ' + page.url());
const facts = await page.evaluate(() => ({ h1: document.querySelector('main h1').textContent, url: location.pathname + location.search, body: document.body.innerText.slice(0, 200) }));
console.log(JSON.stringify(facts));
await ctx.close();
await browser.close();
