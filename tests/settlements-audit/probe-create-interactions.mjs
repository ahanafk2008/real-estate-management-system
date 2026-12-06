// AUDIT-ONLY: create-flow interaction probe (method dropdown + confirm dialog).
// The Confirm button is never clicked.
import { chromium } from '@playwright/test';
import { BASE, mobileCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const BMR218 = '7a8ec0e3-730e-49c0-bc7a-8b5ed85a48ce';
const VIEWPORTS = [[320, 568], [375, 667], [414, 896]];

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  const results = [];
  for (const [w, h] of VIEWPORTS) {
    const tag = `${w}x${h}`;
    const ctx = await mobileCtx(browser, cookies, w, h);
    const page = await ctx.newPage();
    const out = { viewport: tag, errors: [] };
    try {
      await page.goto(`${BASE}/financial/settlements/new?bmr=${BMR218}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1800);
      if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
        cookies = await login(browser);
        throw new Error('session expired — re-run');
      }
      out.controls = await page.evaluate(() =>
        Array.from(document.querySelectorAll('main button, main input, main textarea')).map((el) => ({
          tag: el.tagName.toLowerCase(), role: el.getAttribute('role'),
          label: el.getAttribute('aria-label'), text: (el.textContent || '').trim().slice(0, 40),
          type: el.getAttribute('type'), name: el.getAttribute('name'),
        })));

      const trigger = page.getByRole('button', { name: 'Settlement method' });
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      await page.waitForTimeout(700);
      out.dropdown = await page.evaluate(() => {
        const lb = document.querySelector('[role="listbox"]');
        if (!lb) return { present: false };
        const r = lb.getBoundingClientRect();
        return {
          present: true,
          rect: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) },
          inViewport: r.top >= -1 && r.bottom <= window.innerHeight + 1 && r.left >= -1 && r.right <= window.innerWidth + 1,
          options: Array.from(lb.querySelectorAll('[role="option"]')).map((o) => o.textContent.trim()),
          scrollable: lb.scrollHeight > lb.clientHeight,
          docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      await shot(page, `create-dropdown-${tag}.png`, false);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      out.dropdownClosedByEscape = await page.evaluate(() => !document.querySelector('[role="listbox"]'));

      const review = page.getByRole('button', { name: /Review settlement/i });
      await review.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      out.scrollBeforeDialog = await page.evaluate(() => Math.round(window.scrollY));
      await review.click();
      await page.waitForTimeout(900);
      out.dialog = await page.evaluate(() => {
        const scope = document.querySelector('.sheet-overlay');
        const body = scope?.querySelector('.overflow-y-auto');
        const btns = Array.from(scope?.querySelectorAll('button') ?? []).map((b) => b.textContent.trim());
        const r = scope?.getBoundingClientRect();
        return {
          open: !!scope,
          lock: document.body.style.overflow,
          panel: r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) } : null,
          scrollY: Math.round(window.scrollY),
          bodyScrollable: body ? body.scrollHeight > body.clientHeight : null,
          buttons: btns,
          confirmDisabled: !!Array.from(scope?.querySelectorAll('button') ?? []).find((b) => /Confirm settlement/.test(b.textContent) && b.disabled),
          docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      await shot(page, `create-confirm-${tag}.png`, false);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
      out.afterEscape = await page.evaluate(() => ({
        overlay: !!document.querySelector('.sheet-overlay'),
        lock: document.body.style.overflow,
        scrollY: Math.round(window.scrollY),
      }));
      await review.click();
      await page.waitForTimeout(900);
      out.reopened = await page.evaluate(() => !!document.querySelector('.sheet-overlay'));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(700);
      out.afterSecondEscape = await page.evaluate(() => ({
        overlay: !!document.querySelector('.sheet-overlay'), lock: document.body.style.overflow, scrollY: Math.round(window.scrollY),
      }));
    } catch (e) {
      out.errors.push(String(e.message).slice(0, 200));
    }
    console.log(tag, JSON.stringify(out.dropdown), 'closed=', out.dropdownClosedByEscape);
    console.log('  dialog=', JSON.stringify(out.dialog));
    console.log('  afterEscape=', JSON.stringify(out.afterEscape), 'reopened=', out.reopened, 'after2=', JSON.stringify(out.afterSecondEscape), 'errors=', JSON.stringify(out.errors));
    results.push(out);
    await ctx.close();
  }
  writeJson('probe-create-interactions.json', results);
  await browser.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
