// AUDIT-ONLY probe: locate the settlement balance-summary grid in the real DOM
// and report every `main .grid` that contains "Total payable", together with its
// parent's container-type and rendered column count, at several widths.
import { chromium } from 'playwright';
import { BASE, cachedCookies, login, desktopCtx, writeJson } from './lib.mjs';

const WIDTHS = [320, 768, 1024, 1280, 1536];

const browser = await chromium.launch();
let cookies = cachedCookies();
if (!cookies) cookies = await login(browser);

const out = {};
const ctx = await desktopCtx(browser, cookies, 1280, 800);
const page = await ctx.newPage();
await page.goto(BASE + '/financial/settlements', { waitUntil: 'domcontentloaded' });
const href = await page.evaluate(() => {
  const a = [...document.querySelectorAll('main a[href*="/financial/settlements/"]')].find((el) =>
    /[0-9a-f-]{20,}/.test(el.getAttribute('href') || '')
  );
  return a ? a.getAttribute('href') : null;
});
await ctx.close();
if (!href) throw new Error('no settlement detail link found on the listing');

for (const w of WIDTHS) {
  const c = await desktopCtx(browser, cookies, w, 900);
  const p = await c.newPage();
  await p.goto(BASE + href, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('main h1', { timeout: 30000 });
  await p.waitForTimeout(500);
  out[w] = await p.evaluate(() => {
    const grids = [...document.querySelectorAll('main .grid')].filter((g) =>
      /Total payable/.test(g.textContent || '')
    );
    const describe = (g) => {
      const par = g.parentElement;
      return {
        tag: g.tagName,
        cls: g.className,
        parentCls: par ? par.className : null,
        parentContainerType: par ? getComputedStyle(par).containerType : null,
        columns: getComputedStyle(g).gridTemplateColumns.split(' ').length,
        width: Math.round(g.getBoundingClientRect().width),
        childCount: g.children.length,
        hasKvRows: !!g.querySelector('div.min-w-0 p') && !!g.querySelector('div.shrink-0'),
      };
    };
    return { matches: grids.map(describe), allGridCount: document.querySelectorAll('main .grid').length };
  });
  await c.close();
}

writeJson('probe-summary-grid.json', out);
console.log(JSON.stringify(out, null, 1));
await browser.close();
