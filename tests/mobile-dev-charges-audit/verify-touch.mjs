import { chromium } from 'playwright';
import fs from 'node:fs';
const cookies = JSON.parse(fs.readFileSync('tests/mobile-dev-charges-audit/_cookies.json', 'utf8'));
const browser = await chromium.launch({ headless: true });
const out = {};
for (const [w, h] of [[320, 568], [360, 640], [390, 844], [430, 932]]) {
  const key = `${w}x${h}`;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36' });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  await page.goto('http://localhost:3000/financial/dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1500);
  out[key] = await page.evaluate((vw) => {
    const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
    const check = (el) => {
      if (!el) return null;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const visible = s.display !== 'none' && s.visibility !== 'hidden' && r.width > 1 && r.height > 1;
      return { rect: R(el), visible, inH: r.left >= -1 && r.right <= vw + 1, covered: (() => { const c = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 0), vw - 1), Math.min(Math.max(r.top + r.height / 2, 0), 800)); return c ? !(el.contains(c) || c === el) : null; })() };
    };
    const main = document.querySelector('main');
    const chips = [...(main ? main.querySelectorAll('a') : [])].filter((a) => /^(All|Active|Cancelled|Paid|Partially paid|Unpaid)$/.test(a.textContent.trim()));
    return {
      search: check(main ? main.querySelector('form[role="search"] input') : null),
      chips: chips.map((a) => ({ label: a.textContent.trim(), ...check(a) })),
      firstDetails: check([...(main ? main.querySelectorAll('ul li button') : [])].find((b) => /^Details$/.test((b.textContent || '').trim())) || null),
      firstBmr: check([...(main ? main.querySelectorAll('ul li a') : [])].find((a) => /^\/bmrs\//.test(a.getAttribute('href') || '')) || null),
      pager: (() => { const n = main ? main.querySelector('nav') : null; if (!n) return { absent: true }; const links = [...n.querySelectorAll('a')].map((a) => ({ t: a.textContent.trim(), ...check(a) })); return { links }; })(),
    };
  }, w);
  // Real tap on first Details via touchscreen, then close
  try {
    await page.locator('main ul li button').filter({ hasText: /^Details$/ }).first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await page.locator('main ul li button').filter({ hasText: /^Details$/ }).first().tap({ timeout: 8000 });
    await page.waitForTimeout(1800);
    const opened = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getAttribute('data-state') === 'open').length);
    const closeBox = await page.locator('[role="dialog"] button[aria-label="Close"]').first().boundingBox().catch(() => null);
    out[key].tapOpen = opened;
    out[key].closeBtn = closeBox ? { x: Math.round(closeBox.x), y: Math.round(closeBox.y), w: Math.round(closeBox.width), h: Math.round(closeBox.height), inH: closeBox.x >= -1 && closeBox.x + closeBox.width <= w + 1 } : null;
    await page.screenshot({ path: `tests/mobile-dev-charges-audit/shots/touch-verify-${key}.png` });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  } catch (e) { out[key].tapErr = String(e).split('\n')[0].slice(0, 160); }
  await ctx.close();
}
// Invalid / nonexistent BMR ids with dev-charges tab
const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx2.addCookies(cookies);
const p2 = await ctx2.newPage();
const errs = [];
p2.on('pageerror', (e) => errs.push(String(e.message || e).slice(0, 100)));
for (const u of ['/bmrs/00000000-0000-0000-0000-000000000000?tab=dev-charges', '/bmrs/not-a-uuid?tab=dev-charges']) {
  await p2.goto('http://localhost:3000' + u, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => { out['edge-' + u] = 'nav-fail:' + String(e).split('\n')[0].slice(0, 100); });
  await p2.waitForTimeout(1500);
  const body = await p2.evaluate(() => document.body.innerText.slice(0, 200).replace(/\s+/g, ' '));
  if (!out['edge-' + u]) out['edge-' + u] = body.slice(0, 160);
}
out.invalidBmrPageErrors = errs;
await ctx2.close();
await browser.close();
fs.writeFileSync('tests/mobile-dev-charges-audit/touch-verify.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1).slice(0, 6000));
