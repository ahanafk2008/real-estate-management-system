// Reproduce run2 failures: (a) full console capture at 768 through the exact
// test flow, (b) picker result-row inner overflow geometry at 320.
import { chromium } from '@playwright/test';
import { BASE, mobileCtx, cachedCookies } from './lib.mjs';

async function main() {
  const browser = await chromium.launch();
  const cookies = cachedCookies();
  const out = {};

  // (a) 768 hydration check — two loads, full console dump.
  {
    const c = await browser.newContext({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });
    const p = await c.newPage();
    const msgs = [];
    p.on('console', (m) => msgs.push({ type: m.type(), text: m.text().slice(0, 500) }));
    p.on('pageerror', (e) => msgs.push({ type: 'pageerror', text: String(e).slice(0, 500) }));
    await p.goto(`${BASE}/login`);
    await p.fill('input[name="email"]', 'staff@rems-dev.test');
    await p.fill('input[name="password"]', 'password123');
    await p.click('button[type="submit"]');
    await p.waitForURL(/\/dashboard/, { timeout: 60000 });
    await p.goto(`${BASE}/financial/settlements`);
    await p.waitForTimeout(1800);
    const errs = msgs.filter((m) => m.type === 'error' || m.type === 'pageerror');
    out.load1 = { errs, total: msgs.length };
    msgs.length = 0;
    await p.reload();
    await p.waitForTimeout(1800);
    out.load2 = { errs: msgs.filter((m) => m.type === 'error' || m.type === 'pageerror'), total: msgs.length };
    await c.close();
  }

  // (b) 320 picker row geometry after selecting BMR 218.
  {
    const c = await mobileCtx(browser, cookies, 320, 844);
    const p = await c.newPage();
    await p.goto(`${BASE}/financial/settlements/new`);
    await p.waitForTimeout(1200);
    await p.getByPlaceholder(/BMR number or customer name/).fill('218');
    await p.getByRole('button', { name: 'Find' }).click();
    await p.waitForTimeout(1200);
    out.rows = await p.evaluate(() => {
      const lis = [...document.querySelectorAll('main ul > li')];
      return lis.slice(0, 3).map((li) => {
        const btn = li.querySelector('button');
        const minw = btn?.querySelector('span.min-w-0');
        const line1 = minw?.querySelector('span.flex');
        const rem = btn?.querySelector('span.shrink-0');
        const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width), self: el.scrollWidth - el.clientWidth }; };
        const a = line1?.getBoundingClientRect();
        const b = rem?.getBoundingClientRect();
        const overlap = a && b ? Math.round(Math.min(a.right, b.right) - Math.max(a.left, b.left)) : null;
        return { btn: box(btn), minw: box(minw), line1: box(line1), rem: box(rem), overlapPx: overlap };
      });
    });
    // After picking → form stage, measure again (state persists).
    await p.locator('main ul li button').first().click();
    await p.waitForTimeout(1500);
    out.formStage = await p.evaluate(() => {
      const minw = document.querySelector('main span.min-w-0');
      const line1 = minw?.querySelector('span.flex');
      const btn = minw?.closest('button');
      const rem = btn?.querySelector('span.shrink-0');
      const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width), self: el.scrollWidth - el.clientWidth }; };
      const a = line1?.getBoundingClientRect();
      const b = rem?.getBoundingClientRect();
      const overlap = a && b ? Math.round(Math.min(a.right, b.right) - Math.max(a.left, b.left)) : null;
      return { minw: box(minw), line1: box(line1), rem: box(rem), overlapPx: overlap, url: location.href };
    });
    await c.close();
  }

  console.log(JSON.stringify(out, null, 1));
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
