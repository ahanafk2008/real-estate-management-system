// Identify the exact element causing document overflow with a long ?q= token.
import { chromium } from '@playwright/test';
import { BASE, mobileCtx, cachedCookies } from './lib.mjs';

const LONG = 'X'.repeat(64);

async function main() {
  const browser = await chromium.launch();
  const cookies = cachedCookies();
  const c = await mobileCtx(browser, cookies, 320, 568);
  const p = await c.newPage();
  await p.goto(`${BASE}/financial/settlements?status=active&q=${LONG}`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  const res = await p.evaluate((token) => {
    const de = document.documentElement;
    const out = { docOverflow: de.scrollWidth - de.clientWidth, culprits: [] };
    // Walk every element; its own scrollWidth > clientWidth with overflow visible
    // or rect extending past viewport, tracking the text nodes containing token.
    for (const el of document.querySelectorAll('main *, header *, form *')) {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const selfOver = el.scrollWidth - el.clientWidth;
      const rectOver = Math.round(r.right - innerWidth);
      if (rectOver > 1 || (selfOver > 1 && s.overflowX === 'visible')) {
        out.culprits.push({
          tag: el.tagName.toLowerCase(),
          cls: String(el.className || '').slice(0, 90),
          rectOver, selfOver, ovx: s.overflowX,
          text: (el.textContent || '').trim().slice(0, 90),
          hasToken: (el.textContent || '').includes(token),
        });
      }
    }
    // Also: does the text inside the empty-state p overflow the p?
    const pEl = [...document.querySelectorAll('main p')].find(x => x.textContent.includes(token));
    if (pEl) {
      const r = pEl.getBoundingClientRect();
      out.emptyP = { rect: { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) }, scrollW: pEl.scrollWidth, clientW: pEl.clientWidth, cls: pEl.className, ow: getComputedStyle(pEl).overflowWrap, wb: getComputedStyle(pEl).wordBreak };
    }
    const input = [...document.querySelectorAll('main input')].find(x => x.value === token);
    if (input) {
      const r = input.getBoundingClientRect();
      out.input = { rect: { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) }, scrollW: input.scrollWidth, clientW: input.clientWidth };
    }
    return out;
  }, LONG);
  console.log(JSON.stringify(res, null, 1));
  await c.close();
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
