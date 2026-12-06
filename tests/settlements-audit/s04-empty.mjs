// S-04 follow-up (read-only): confirm the zero-result empty-state copy renders
// (EmptyState titles live in a <p>, not an h2) and the subtitle stays accurate.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson } from './lib.mjs';

const CASES = [
  '/financial/settlements?q=zzz-no-match',
  '/financial/settlements?q=zzz-no-match&page=999999',
  '/financial/settlements?status=cancelled&q=zzz-no-match&page=999999',
];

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
  const out = [];
  for (const url of CASES) {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(1400);
    const r = await page.evaluate(() => {
      const h1 = document.querySelector('main h1');
      return {
        subtitle: h1?.parentElement?.querySelector('p')?.textContent.trim().replace(/\s+/g, ' ') ?? null,
        emptyText: (document.body.innerText.match(/No matching settlements|No settlements yet|No cancelled settlements/g) || [])[0] ?? null,
        rows: document.querySelectorAll('main table tbody tr').length,
        clearSearch: /Clear search/.test(document.body.innerText),
      };
    });
    out.push({ url, ...r });
    console.log(`${url} -> sub=${JSON.stringify(r.subtitle)} empty=${JSON.stringify(r.emptyText)} rows=${r.rows} clear=${r.clearSearch}`);
  }
  writeJson('s04-empty.json', out);
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
