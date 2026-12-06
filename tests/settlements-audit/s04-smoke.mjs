// S-04 smoke follow-up (read-only): confirm S-01 ordinary payment renders the
// not-found UI and identify the BMR of the cancelled detail opened in S-02.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson } from './lib.mjs';

const ORDINARY = '5b5b9465-c4a8-439d-9ff6-cdf8cfd1e2fb';
const CANCELLED = 'ad73ae24-b6c9-461d-8880-30b2cb576c4f';

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await desktopCtx(browser, cookies, 1440, 900);
  let page = await ctx.newPage();
  await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await ctx.close();
    cookies = await login(browser);
    ctx = await desktopCtx(browser, cookies, 1440, 900);
    page = await ctx.newPage();
  }
  const read = async (url) => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(1400);
    return page.evaluate(() => ({
      h1: document.querySelector('main h1')?.textContent.trim() ?? null,
      subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.trim().replace(/\s+/g, ' ') ?? null,
      bmrNumbers: [...new Set((document.body.innerText.match(/BMR \d+/g) || []))].slice(0, 5),
      emptyTitle: document.querySelector('main h2')?.textContent.trim() ?? null,
      bodyHead: document.body.innerText.slice(0, 300).replace(/\s+/g, ' '),
    }));
  };
  const out = {
    s01_ordinary: await read(`${BASE}/financial/settlements/${ORDINARY}`),
    s02_cancelled: await read(`${BASE}/financial/settlements/${CANCELLED}`),
  };
  console.log('S-01 ordinary:', JSON.stringify(out.s01_ordinary));
  console.log('S-02 cancelled:', JSON.stringify(out.s02_cancelled));
  writeJson('s04-smoke.json', out);
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
