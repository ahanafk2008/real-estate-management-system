// AUDIT-ONLY mobile create-flow sweep: BMR picker -> form -> method dropdown ->
// Review-settlement ConfirmDialog. The confirm button is NEVER clicked.
import { chromium } from '@playwright/test';
import { BASE, PORTRAIT, mobileCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';
import { measure, log } from './sweep-mobile-lib.mjs';

const VIEWPORTS = PORTRAIT;

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await mobileCtx(browser, cookies, 320, 568);
  let page = await ctx.newPage();
  await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await ctx.close();
    cookies = await login(browser);
  }
  const results = [];
  for (const [w, h] of VIEWPORTS) {
    const tag = `${w}x${h}`;
    const c = await mobileCtx(browser, cookies, w, h);
    const p = await c.newPage();
    const flow = { viewport: tag, errors: [] };
    await p.goto(`${BASE}/financial/settlements/new`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1400);
    flow.pickerMeasure = await measure(p);
    log(`${tag} picker`, flow.pickerMeasure);
    try {
      await p.getByPlaceholder(/BMR number or customer name/).fill('218');
      await p.getByRole('button', { name: 'Find' }).click();
      await p.waitForTimeout(2800);
      flow.results = await p.evaluate(() =>
        Array.from(document.querySelectorAll('main ul > li button')).map((b) => b.innerText.replace(/\s+/g, ' ').slice(0, 90)));
      if (flow.results.length > 0) {
        await p.locator('main ul > li button').first().click();
        await p.waitForURL(/bmr=/, { timeout: 30000 });
        await p.waitForTimeout(2600);
      }
      flow.urlAfterPick = p.url();
      flow.formMeasure = await measure(p);
      log(`${tag} form`, flow.formMeasure);
      await shot(p, `settle-form-${tag}.png`, true);

      const trigger = p.getByRole('combobox', { name: /Settlement method/i }).first();
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      await p.waitForTimeout(700);
      flow.dropdown = await p.evaluate(() => {
        const lb = document.querySelector('[role="listbox"]');
        if (!lb) return { present: false };
        const r = lb.getBoundingClientRect();
        return {
          present: true,
          rect: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) },
          inViewport: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth,
          options: Array.from(lb.querySelectorAll('[role="option"]')).map((o) => o.textContent.trim()),
          scrollable: lb.scrollHeight > lb.clientHeight,
        };
      });
      await shot(p, `settle-dropdown-${tag}.png`, false);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(500);
      flow.dropdownAfterEsc = await p.evaluate(() => !!document.querySelector('[role="listbox"]'));

      const reviewBtn = p.getByRole('button', { name: /Review settlement/i }).first();
      await reviewBtn.scrollIntoViewIfNeeded();
      await reviewBtn.click();
      await p.waitForTimeout(800);
      flow.confirmDialog = await p.evaluate(() => {
        const scope = document.querySelector('.sheet-overlay') || document.querySelector('[role="dialog"]');
        const btns = Array.from(document.querySelectorAll('button')).map((b) => b.textContent.trim());
        const dialogBody = document.querySelector('.sheet-overlay .overflow-y-auto');
        return {
          open: !!scope,
          lock: document.body.style.overflow,
          docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          panelRect: scope ? (() => { const r = scope.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), width: Math.round(r.width) }; })() : null,
          hasConfirm: btns.some((b) => /Confirm settlement/.test(b)),
          dialogScrollable: dialogBody ? dialogBody.scrollHeight > dialogBody.clientHeight : null,
          buttons: btns.slice(-5),
        };
      });
      await shot(p, `settle-confirm-${tag}.png`, false);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(700);
      flow.afterEscape = await p.evaluate(() => ({
        overlay: !!document.querySelector('.sheet-overlay'),
        lock: document.body.style.overflow,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }));
      await reviewBtn.click();
      await p.waitForTimeout(700);
      flow.reopened = await p.evaluate(() => !!document.querySelector('.sheet-overlay'));
      await p.keyboard.press('Escape');
      await p.waitForTimeout(600);
      await p.evaluate(() => window.scrollTo(0, 500));
      await p.waitForTimeout(400);
      flow.scrollAfter = await p.evaluate(() => ({
        y: window.scrollY,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }));
    } catch (e) {
      flow.errors.push(String(e.message).slice(0, 220));
    }
    results.push(flow);
    await c.close();
  }
  writeJson('sweep-mobile-create.json', results);
  console.log('create-flow sweep complete');
  await browser.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
