// Which candidate CSS fully cures the long-token overflow (doc = 0) without
// harming the normal (short-query) rendering?
import { chromium } from '@playwright/test';
import { BASE, mobileCtx, cachedCookies } from './lib.mjs';

const LONG = 'X'.repeat(64);

async function measure(p) {
  return p.evaluate(() => {
    const target = [...document.querySelectorAll('main p')].find(x => x.className.includes('max-w-sm'));
    const r = target?.getBoundingClientRect();
    return {
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      pBox: r ? { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) } : null,
      textLines: target ? Math.round(target.getBoundingClientRect().height / parseFloat(getComputedStyle(target).lineHeight)) : null,
      vwInner: innerWidth,
      vwClient: document.documentElement.clientWidth,
    };
  });
}

async function main() {
  const browser = await chromium.launch();
  const cookies = cachedCookies();

  for (const mode of ['break-words+w-full', 'break-all', 'overflow-wrap:anywhere']) {
    const c = await mobileCtx(browser, cookies, 320, 568);
    const p = await c.newPage();
    await p.goto(`${BASE}/financial/settlements?status=active&q=${LONG}`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    const applied = await p.evaluate((m) => {
      const t = [...document.querySelectorAll('main p')].find(x => x.className.includes('max-w-sm'));
      if (!t) return false;
      if (m === 'break-words+w-full') { t.style.overflowWrap = 'break-word'; t.style.width = '100%'; t.style.maxWidth = '24rem'; }
      if (m === 'break-all') { t.style.wordBreak = 'break-all'; }
      if (m === 'overflow-wrap:anywhere') { t.style.overflowWrap = 'anywhere'; }
      void document.documentElement.offsetHeight;
      return true;
    }, mode);
    const long = await measure(p);
    // Normal rendering: short query must look unchanged
    await p.goto(`${BASE}/financial/settlements?status=active&q=Mahmuda`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    const normal = await p.evaluate(() => {
      const t = [...document.querySelectorAll('main p')].find(x => x.className.includes('max-w-sm'));
      const r = t?.getBoundingClientRect();
      return { pBox: r ? { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) } : null, doc: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    console.log(`${mode}: applied=${applied} LONG=${JSON.stringify(long)} NORMAL(short)=${JSON.stringify(normal)}`);
    await c.close();
  }
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
