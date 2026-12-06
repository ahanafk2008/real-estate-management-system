// AUDIT-ONLY probe: out-of-range page rendering + desktop post-mobile regression.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const DETAIL_227 = '/financial/settlements/25737291-9771-41ae-a1ec-86bddcbbade3';

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  const out = {};
  let d = await desktopCtx(browser, cookies, 1280, 800);
  let p = await d.newPage();
  await p.goto(`${BASE}/financial/settlements?page=2`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await p.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await d.close();
    cookies = await login(browser);
    d = await desktopCtx(browser, cookies, 1280, 800);
    p = await d.newPage();
    await p.goto(`${BASE}/financial/settlements?page=2`, { waitUntil: 'domcontentloaded' });
  }
  await p.waitForTimeout(1500);
  out.page2 = await p.evaluate(() => ({
    main: document.querySelector('main').innerText.replace(/\s+/g, ' ').slice(0, 600),
    rowCount: document.querySelectorAll('main table tbody tr').length,
    cardCount: Array.from(document.querySelectorAll('main ul > li')).filter((li) => /BMR \d+/.test(li.textContent)).length,
    nav: !!document.querySelector('main nav'),
    links: Array.from(document.querySelectorAll('main a')).map((a) => a.getAttribute('href')).filter((h) => h && h.includes('page=')),
  }));
  await shot(p, 'desktop-page2-empty.png', true);
  console.log('PAGE2:', JSON.stringify(out.page2));

  await p.goto(`${BASE}/financial/settlements?status=cancelled&page=4`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1400);
  out.cancelledPage4 = await p.evaluate(() => ({
    main: document.querySelector('main').innerText.replace(/\s+/g, ' ').slice(0, 420),
    rowCount: document.querySelectorAll('main table tbody tr').length,
    nav: !!document.querySelector('main nav'),
  }));
  console.log('CANCELLED page=4:', JSON.stringify(out.cancelledPage4));
  await d.close();

  const d2 = await desktopCtx(browser, cookies, 1440, 900);
  const p2 = await d2.newPage();
  const consoleErrors = [];
  const bad = [];
  p2.on('console', (c) => { if (c.type() === 'error') consoleErrors.push(c.text().slice(0, 200)); });
  p2.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 120)}`); });
  const urlset = [
    '/financial/settlements',
    '/financial/settlements?q=227',
    '/financial/settlements?status=cancelled',
    '/financial/settlements/new',
    DETAIL_227,
  ];
  const regression = [];
  for (const u of urlset) {
    const r = await p2.goto(BASE + u, { waitUntil: 'domcontentloaded' });
    await p2.waitForTimeout(1300);
    const s = await p2.evaluate(() => ({
      h1: document.querySelector('main h1')?.textContent.trim() ?? null,
      rows: document.querySelectorAll('main table tbody tr').length,
      cards: Array.from(document.querySelectorAll('main ul > li')).filter((li) => /BMR \d+/.test(li.textContent)).length,
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tableScroll: (() => { const w = document.querySelector('main .overflow-x-auto'); return w ? { cw: w.clientWidth, sw: w.scrollWidth } : null; })(),
    }));
    regression.push({ url: u, status: r ? r.status() : null, ...s });
    console.log('REGRESSION', u, JSON.stringify(s));
  }
  out.regression = { regression, consoleErrors, badResponses: bad };
  console.log('regression console errors:', JSON.stringify(consoleErrors), 'bad:', JSON.stringify(bad));
  writeJson('probe-focused-a.json', out);
  await d2.close();
  await browser.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
