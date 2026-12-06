// Post-fix verification: touch targets + long-query overflow + View BMR.
import { chromium } from '@playwright/test';
import { BASE, mobileCtx, desktopCtx, cachedCookies } from './lib.mjs';

const LONG = 'X'.repeat(64);

async function main() {
  const browser = await chromium.launch();
  const cookies = cachedCookies();
  const out = [];
  for (const w of [320, 390, 440]) {
    const c = await mobileCtx(browser, cookies, w, 844);
    const p = await c.newPage();
    const cerrs = [];
    p.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 120)); });
    await p.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1400);
    const list = await p.evaluate(() => {
      const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const cardsUl = document.querySelector('main ul.lg\\:hidden');
      const details = [...document.querySelectorAll('main a')].filter(a => /\/financial\/settlements\/[0-9a-f-]{20,}/.test(a.getAttribute('href') || '') && vis(a));
      const titles = cardsUl ? [...cardsUl.querySelectorAll('li a')].filter(a => /BMR \d+/.test(a.textContent)) : [];
      const box = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; };
      return {
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        details: details.slice(0, 2).map(box),
        titles: titles.slice(0, 2).map(box),
        cards: [...cardsUl.children].length,
        tableVisible: [...document.querySelectorAll('main table')].some(vis),
      };
    });
    await p.goto(`${BASE}/financial/settlements?status=active&q=${LONG}`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    const long = await p.evaluate(() => {
      const t = [...document.querySelectorAll('main p')].find(x => x.className.includes('max-w-sm'));
      const r = t?.getBoundingClientRect();
      return {
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        emptyVisible: document.body.innerText.includes('No matching settlements'),
        pBox: r ? { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) } : null,
        vw: document.documentElement.clientWidth,
      };
    });
    // detail View BMR (first active settlement id via cancelled-free direct list card)
    let detail = null;
    await p.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    const href = await p.evaluate(() => document.querySelector('main ul.lg\\:hidden a[href*="/financial/settlements/"]')?.getAttribute('href') ?? null);
    if (href) {
      await p.goto(BASE + href, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(1400);
      detail = await p.evaluate(() => {
        const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const vb = [...document.querySelectorAll('main a')].find(a => a.textContent.trim() === 'View BMR' && vis(a));
        const r = vb?.getBoundingClientRect();
        return {
          doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          viewBmr: r ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
        };
      });
    }
    out.push({ w, list, long, detail, errs: cerrs });
    await c.close();
  }
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
