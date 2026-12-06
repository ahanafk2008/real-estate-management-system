// AUDIT-ONLY: (1) cancelled-settlement statement cancel date per settlement,
// (2) detail route 404 for a payment that is NOT identity-matched.
import path from 'node:path';
import { chromium } from '@playwright/test';
import { BASE, OUT, desktopCtx, cachedCookies, login, writeJson } from './lib.mjs';

const OLDEST_CANCELLED_230 = 'b5a1e74a-5cd4-4df2-bb9a-2f69ba94cd5c'.slice(0, 0) || 'b5a1e74a'; // prefix placeholder
const NON_MATCHED_PAYMENT = 'ea4181e2-74d5-4388-9c46-1a9dab9b1aa8'; // BMR 218, created after the seed tx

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
  const out = {};

  // (2) non-matched payment id must 404
  const resp = await page.goto(`${BASE}/financial/settlements/${NON_MATCHED_PAYMENT}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  out.nonMatched = {
    status: resp ? resp.status() : null,
    body: await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 160)),
  };
  console.log('NON-MATCHED payment detail:', JSON.stringify(out.nonMatched));

  // (1) oldest cancelled settlement of BMR 230 — find its full id from the tab
  await page.goto(`${BASE}/financial/settlements?status=cancelled`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const hrefs = await page.evaluate(() =>
    Array.from(document.querySelectorAll('main a[href*="/financial/settlements/"]'))
      .map((a) => a.getAttribute('href'))
      .filter((h) => /\/financial\/settlements\/[0-9a-fA-F-]{10,}$/.test(h || '')));
  out.cancelledHrefs = [...new Set(hrefs)];
  console.log('cancelled detail hrefs:', JSON.stringify(out.cancelledHrefs));

  // Open the FIRST (newest) and LAST (oldest) cancelled settlements and note dates.
  for (const [label, href] of [['newest', out.cancelledHrefs[0]], ['oldest', out.cancelledHrefs[out.cancelledHrefs.length - 1]]]) {
    if (!href) continue;
    await page.goto(BASE + href, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    out[label] = await page.evaluate(() => ({
      h1: document.querySelector('main h1')?.textContent.trim(),
      subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.replace(/\s+/g, ' ').trim(),
      dl: Object.fromEntries(Array.from(document.querySelectorAll('main dl > div')).map((d) => [
        d.querySelector('dt')?.textContent.trim(), d.querySelector('dd')?.textContent.trim().replace(/\s+/g, ' '),
      ])),
    }));
    console.log(label, JSON.stringify(out[label]));
  }
  writeJson('probe-cancelled-detail.json', out);
  await ctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
