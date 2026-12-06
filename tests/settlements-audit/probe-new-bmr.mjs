// AUDIT-ONLY: /financial/settlements/new?bmr= input handling + BMR page view.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const CASES = [
  '/financial/settlements/new?bmr=abc',
  '/financial/settlements/new?bmr=123e4567-e89b-12d3-a456-426614174000',
  '/financial/settlements/new?bmr=00000000-0000-0000-0000-000000000000',
  '/financial/settlements/new?bmr=',
];
const BMR_227 = '/bmrs/813373a7-cada-4bb1-9273-becc9efc1447';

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
    const bad = [];
    const onResp = (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 110)}`); };
    page.on('response', onResp);
    let status = null;
    try {
      const r = await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      status = r ? r.status() : null;
      await page.waitForTimeout(2000);
    } catch (e) { status = `ERR ${String(e.message).slice(0, 70)}`; }
    const body = await page.evaluate(() => ({
      bodyText: document.body.innerText.replace(/\s+/g, ' ').slice(0, 260),
      mainExists: !!document.querySelector('main'),
      hasErrorBoundary: /couldn.t load|server error/i.test(document.body.innerText),
    }));
    page.off('response', onResp);
    out.push({ url, status, ...body, badResponses: bad });
    console.log(`${url} -> HTTP ${status} | main=${body.mainExists} | err=${body.hasErrorBoundary} | bad=${JSON.stringify(bad)}\n   ${body.bodyText.slice(0, 150)}`);
    if (!body.mainExists || body.hasErrorBoundary) await shot(page, `new-bmr-${url.split('=')[1] || 'empty'}.png`.replace(/[^\w.-]/g, '_'), false);
  }

  // BMR page for a settled BMR: is the settlement visible there?
  const r = await page.goto(BASE + BMR_227, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const bmr = await page.evaluate(() => {
    const hrefs = Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href')).filter(Boolean);
    return {
      status: r => r.status,
      h1: document.querySelector('main h1')?.textContent.trim() ?? null,
      subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.trim() ?? null,
      settlementLinks: hrefs.filter((h) => h.includes('/financial/settlements/')),
      paymentLinks: hrefs.filter((h) => h.includes('/financial/payments/')).length,
      bodyText: document.body.innerText.replace(/\s+/g, ' ').slice(0, 900),
      tabs: Array.from(document.querySelectorAll('main [role="tab"], main nav a, main button')).map((e) => e.textContent.trim()).slice(0, 20),
    };
  });
  console.log('\nBMR 227 page:', JSON.stringify({ h1: bmr.h1, subtitle: bmr.subtitle, settlementLinks: bmr.settlementLinks, paymentLinks: bmr.paymentLinks }));
  console.log('BMR 227 text:', bmr.bodyText);
  console.log('BMR 227 controls:', JSON.stringify(bmr.tabs));
  await shot(page, 'bmr-227-desktop.png', true);
  writeJson('probe-new-and-bmr.json', { cases: out, bmr227: { ...bmr, httpStatus: r ? r.status() : null } });
  await ctx.close();
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
