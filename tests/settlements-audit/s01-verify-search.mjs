// S-01: global search settlement results must point at the true settlement payment.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const browser = await chromium.launch();
let cookies = cachedCookies();
let ctx = await desktopCtx(browser, cookies, 1440, 900);
let page = await ctx.newPage();
await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
if (/Sign in/i.test((await page.evaluate(() => document.body.innerText)).slice(0, 200))) {
  await ctx.close();
  cookies = await login(browser);
  ctx = await desktopCtx(browser, cookies, 1440, 900);
  page = await ctx.newPage();
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
}
const out = {};
for (const q of ['307', '243', '218']) {
  const input = page.locator('input[placeholder*="Search"]').first();
  await input.click();
  await input.fill('');
  await page.keyboard.type(q, { delay: 80 });
  let rows = [];
  for (let i = 0; i < 16; i++) {
    await page.waitForTimeout(500);
    rows = await page.evaluate(() => {
      const list = document.querySelector('[role="listbox"]');
      if (!list) return [];
      return Array.from(list.querySelectorAll('*'))
        .filter((el) => el.children.length === 0 && el.textContent.trim())
        .map((el) => el.textContent.replace(/\s+/g, ' ').trim())
        .filter((t, i, a) => a.indexOf(t) === i)
        .slice(0, 20);
    });
    if (rows.length) break;
  }
  const hrefs = await page.evaluate(() => Array.from(document.querySelectorAll('[role="listbox"] a')).map((a) => a.getAttribute('href')));
  out[q] = { rows, hrefs };
  console.log(`query "${q}" →`, JSON.stringify(out[q]));
  await shot(page, `after-fix-search-${q}.png`, false);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
}
writeJson('s01-verify-search.json', out);
await ctx.close();
await browser.close();

