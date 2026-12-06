// AUDIT-ONLY desktop sweep: list surfaces, pagination matrix, invalid inputs.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const MATRIX = [
  '/financial/settlements',
  '/financial/settlements?page=1',
  '/financial/settlements?page=2',
  '/financial/settlements?page=999999',
  '/financial/settlements?page=0',
  '/financial/settlements?page=-1',
  '/financial/settlements?page=abc',
  '/financial/settlements?page=1.9',
  '/financial/settlements?page=',
  '/financial/settlements?status=cancelled',
  '/financial/settlements?status=cancelled&page=2',
  '/financial/settlements?status=cancelled&page=999999',
  '/financial/settlements?status=cancelled&page=abc',
  '/financial/settlements?status=bogus',
  '/financial/settlements?status=ACTIVE',
  '/financial/settlements?q=307',
  '/financial/settlements?q=307&page=999999',
  '/financial/settlements?q=zzz-no-match',
  '/financial/settlements?q=zzz-no-match&page=999999',
  '/financial/settlements?status=cancelled&q=zzz-no-match',
  '/financial/settlements?q=%25',
  '/financial/settlements?q=%2C',
  '/financial/settlements?q=%22',
  '/financial/settlements?q=%28',
  '/financial/settlements?unexpected=1&foo=bar',
  '/financial/settlements?q=',
  '/financial/settlements?status=',
];

async function capture(page, url) {
  const consoleErrors = [];
  const bad = [];
  const onConsole = (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 250)); };
  const onResponse = (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 130)}`); };
  page.on('console', onConsole);
  page.on('response', onResponse);
  let status = null;
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    status = resp ? resp.status() : null;
    await page.waitForTimeout(1400);
  } catch (e) {
    status = `NAV-ERROR ${String(e.message).slice(0, 90)}`;
  }
  const data = await page.evaluate(() => {
    const t = (el) => (el ? el.textContent.trim().replace(/\s+/g, ' ') : null);
    const h1 = document.querySelector('main h1');
    return {
      h1: t(h1),
      subtitle: h1?.parentElement ? t(h1.parentElement.querySelector('p')) : null,
      desktopRows: document.querySelectorAll('main table tbody tr').length,
      mobileRows: Array.from(document.querySelectorAll('main ul > li')).filter((li) =>
        /BMR \d+/.test(li.textContent)).length,
      pager: t(document.querySelector('main nav')),
      pagerLinks: Array.from(document.querySelectorAll('main nav a')).map((a) => a.getAttribute('href')),
      emptyTitle: t(document.querySelector('main h2')),
      detailLinks: Array.from(document.querySelectorAll('main a[href*="/financial/settlements/"]'))
        .map((a) => a.getAttribute('href'))
        .filter((h) => /\/financial\/settlements\/[0-9a-fA-F-]{10,}$/.test(h || '')),
      errorBoundary: /something went wrong|unexpected error|Application error/i.test(document.body.innerText),
      bodyHead: document.body.innerText.slice(0, 260).replace(/\s+/g, ' '),
    };
  });
  page.off('console', onConsole);
  page.off('response', onResponse);
  return { url, status, ...data, consoleErrors, badResponses: bad };
}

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
  const results = [];
  for (const url of MATRIX) {
    const r = await capture(page, BASE + url);
    results.push(r);
    console.log(
      `${url.replace('/financial/settlements', '') || '(plain)'} -> ${r.status} | sub=${JSON.stringify(r.subtitle)} | rows=${r.desktopRows}/${r.mobileRows} | pager=${JSON.stringify(r.pager)} | empty=${JSON.stringify(r.emptyTitle)} | err=${r.errorBoundary} | console=${r.consoleErrors.length} | bad=${r.badResponses.length}`
    );
  }
  writeJson('probe-pagination.json', results);

  // Invalid detail-route inputs.
  const DETAILS = [
    '/financial/settlements/abc',
    '/financial/settlements/not-a-uuid',
    '/financial/settlements/00000000-0000-0000-0000-000000000000',
    '/financial/settlements/123e4567-e89b-12d3-a456-426614174000',
    '/financial/settlements/%20',
    '/financial/settlements/1',
  ];
  const detailResults = [];
  for (const url of DETAILS) {
    const r = await capture(page, BASE + url);
    detailResults.push(r);
    console.log(`DETAIL ${url.split('/').pop()} -> ${r.status} | h1=${JSON.stringify(r.h1)} | err=${r.errorBoundary} | bad=${r.badResponses.join(',')}`);
    if (r.status !== 200 || r.errorBoundary) await shot(page, `invalid-${url.split('/').pop().replace(/[^\w-]/g, '_')}.png`);
  }
  writeJson('probe-invalid-detail.json', detailResults);

  await browser.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });

export { capture };
