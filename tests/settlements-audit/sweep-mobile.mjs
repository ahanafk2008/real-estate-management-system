// AUDIT-ONLY mobile forensic sweep for Settlements (main runner).
import { chromium } from '@playwright/test';
import path from 'node:path';
import { BASE, OUT, PORTRAIT, mobileCtx, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';
import { measure, log } from './sweep-mobile-lib.mjs';

const VIEWPORTS = PORTRAIT;

const CANCELLED_DETAIL = '/financial/settlements/2385e0ac-a714-4f42-b5bc-fa87895c94e5';

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let dctx = await desktopCtx(browser, cookies, 1440, 900);
  let dpage = await dctx.newPage();
  await dpage.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await dpage.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await dctx.close();
    cookies = await login(browser);
    dctx = await desktopCtx(browser, cookies, 1440, 900);
    dpage = await dctx.newPage();
    await dpage.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  }
  await dpage.waitForTimeout(1600);
  const linkMap = await dpage.evaluate(() =>
    Array.from(document.querySelectorAll('main table tbody tr')).map((tr) => ({
      text: tr.innerText.replace(/\s+/g, ' ').slice(0, 110),
      href: tr.querySelector('a[href*="/financial/settlements/"]')?.getAttribute('href') || null,
      amount: tr.querySelector('td:nth-child(3)')?.textContent.trim() || null,
    })));
  writeJson('probe-link-map.json', linkMap);
  console.log('--- desktop list rows ---');
  for (const r of linkMap) console.log('  ', r.text, '=>', r.href);
  const biggest = linkMap
    .map((r) => ({ ...r, num: Number((r.amount || '').replace(/[^0-9.]/g, '')) }))
    .sort((a, b) => b.num - a.num)[0];
  console.log('largest amount row:', JSON.stringify(biggest));
  await dctx.close();

  const results = [];
  for (const [w, h] of VIEWPORTS) {
    const tag = `${w}x${h}`;
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    const entry = { viewport: tag, steps: [] };

    await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1300);
    let m = await measure(page);
    log(`${tag} active`, m);
    entry.steps.push({ step: 'active-list', ...m });
    await shot(page, `settle-list-active-${tag}.png`, true);

    await page.goto(`${BASE}/financial/settlements?status=cancelled`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    m = await measure(page);
    log(`${tag} cancelled`, m);
    entry.steps.push({ step: 'cancelled-list', ...m });
    await shot(page, `settle-list-cancelled-${tag}.png`, true);

    if (biggest?.href) {
      const resp = await page.goto(BASE + biggest.href, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1300);
      m = await measure(page);
      log(`${tag} detail-largest`, m);
      const det = await page.evaluate(() => ({
        wrappers: Array.from(document.querySelectorAll('main .overflow-x-auto')).map((el) => ({
          clientWidth: el.clientWidth, scrollWidth: el.scrollWidth, scrollable: el.scrollWidth > el.clientWidth,
        })),
        bodyText: document.body.innerText.replace(/\s+/g, ' ').slice(0, 240),
      }));
      entry.steps.push({ step: 'detail-largest', status: resp ? resp.status() : null, ...m, ...det });
      await shot(page, `settle-detail-large-${tag}.png`, true);
    }

    const r4 = await page.goto(BASE + CANCELLED_DETAIL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    m = await measure(page);
    log(`${tag} detail-cancelled`, m);
    entry.steps.push({ step: 'detail-cancelled', status: r4 ? r4.status() : null, ...m });
    await shot(page, `settle-detail-cancelled-${tag}.png`, true);
    results.push({ viewport: tag, steps: entry.steps });
    await ctx.close();
  }
  writeJson('sweep-mobile-list.json', results);
  console.log('list+detail sweep complete');
  await browser.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
