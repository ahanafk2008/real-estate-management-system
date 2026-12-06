// S-01: /search results — the Settlements group must link to the true settlement payment.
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
}
const out = {};
for (const q of ['307', '243', '218', '230']) {
  const resp = await page.goto(`${BASE}/search?q=${q}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const data = await page.evaluate(() => {
    const links = Array.from(document.querySelectorAll('a[href*="/financial/settlements/"]'));
    const body = document.body.innerText.replace(/\s+/g, ' ');
    return {
      status: 1,
      settlementLinks: [...new Set(links.map((a) => a.getAttribute('href')))],
      settlementSection: /Settlements/i.test(body),
      textSnippet: body.slice(0, 0),
      hasFalsePositiveHint: /1,28,000/.test(body),
    };
  });
  out[q] = { http: resp ? resp.status() : null, ...data };
  console.log(`/search?q=${q} →`, JSON.stringify(out[q]));
  await shot(page, `after-fix-searchpage-${q}.png`, false);
}
writeJson('s01-verify-search-page.json', out);
await ctx.close();
await browser.close();
