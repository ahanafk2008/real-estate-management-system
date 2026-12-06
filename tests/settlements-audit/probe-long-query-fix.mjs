// Does `break-words` (overflow-wrap: break-word) on the EmptyState description
// p fully cure the long-token document overflow at 320?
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
  const before = await p.evaluate(() => ({
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    vw: innerWidth,
  }));
  // Apply the candidate fix live
  const after = await p.evaluate(() => {
    const target = [...document.querySelectorAll('main p')].find(x => x.className.includes('max-w-sm'));
    if (!target) return { found: false };
    target.style.overflowWrap = 'break-word';
    // force reflow
    void document.documentElement.offsetHeight;
    const r = target.getBoundingClientRect();
    return {
      found: true,
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      pRect: { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) },
      pScrollW: target.scrollWidth, pClientW: target.clientWidth,
      vw: innerWidth,
    };
  });
  console.log(JSON.stringify({ before, after }, null, 1));
  await c.close();
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
