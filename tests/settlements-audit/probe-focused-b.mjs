// AUDIT-ONLY probe: 320px nested-scroll swipes + settlement PDF dialog lifecycle.
import { chromium } from '@playwright/test';
import { BASE, mobileCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const DETAIL_227 = '/financial/settlements/25737291-9771-41ae-a1ec-86bddcbbade3';

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  const m = await mobileCtx(browser, cookies, 320, 568);
  let mp = await m.newPage();
  await mp.goto(BASE + DETAIL_227, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await mp.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await m.close();
    cookies = await login(browser);
  }
  const mm = await mobileCtx(browser, cookies, 320, 568);
  mp = await mm.newPage();
  await mp.goto(BASE + DETAIL_227, { waitUntil: 'domcontentloaded' });
  await mp.waitForTimeout(1800);

  const out = {};
  const before = await mp.evaluate(() => ({
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    scrollY: window.scrollY,
    wrappers: Array.from(document.querySelectorAll('main .overflow-x-auto')).map((el) => ({ sl: el.scrollLeft, sw: el.scrollWidth, cw: el.clientWidth })),
  }));
  const box = await mp.evaluate(() => {
    const el = document.querySelector('main .overflow-x-auto');
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width) };
  });
  const swipe = { before, box, steps: [] };
  if (box) {
    for (let i = 0; i < 3; i++) {
      await mp.touchscreen.tap(box.x, box.y);
      await mp.mouse.move(box.x + 120, box.y);
      await mp.mouse.down();
      await mp.mouse.move(box.x - 60, box.y, { steps: 12 });
      await mp.mouse.up();
      await mp.waitForTimeout(500);
      swipe.steps.push(await mp.evaluate(() => ({
        wrappers: Array.from(document.querySelectorAll('main .overflow-x-auto')).map((el) => el.scrollLeft),
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        scrollY: window.scrollY,
      })));
    }
  }
  console.log('SWIPE:', JSON.stringify(swipe));
  out.swipe = swipe;
  await shot(mp, 'mobile-320-detail-after-swipe.png', true);

  await mp.evaluate(() => window.scrollTo(0, 400));
  await mp.waitForTimeout(400);
  const pdfBtn = mp.getByRole('button', { name: /Generate PDF/i }).first();
  let dialog = {};
  try {
    await pdfBtn.scrollIntoViewIfNeeded();
    await pdfBtn.click();
    await mp.waitForTimeout(1000);
    dialog = await mp.evaluate(() => {
      const scope = document.querySelector('.sheet-overlay');
      const body = scope?.querySelector('.overflow-y-auto');
      const btns = Array.from(scope?.querySelectorAll('button') ?? []).map((b) => b.textContent.trim());
      return {
        open: !!scope,
        lock: document.body.style.overflow,
        panel: scope ? (() => { const r = scope.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) }; })() : null,
        bodyScrollable: body ? body.scrollHeight > body.clientHeight : null,
        buttons: btns,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    await shot(mp, 'mobile-320-pdf-dialog.png', false);
    await mp.screenshot({ path: 'tests/settlements-audit/shots/mobile-320-pdf-dialog-viewport.png' });
    await mp.keyboard.press('Escape');
    await mp.waitForTimeout(800);
    dialog.afterEscape = await mp.evaluate(() => ({
      overlay: !!document.querySelector('.sheet-overlay'), lock: document.body.style.overflow, scrollY: window.scrollY,
    }));
    await pdfBtn.click();
    await mp.waitForTimeout(900);
    dialog.reopened = await mp.evaluate(() => !!document.querySelector('.sheet-overlay'));
    await mp.keyboard.press('Escape');
    await mp.waitForTimeout(600);
    dialog.afterSecondEscape = await mp.evaluate(() => ({
      overlay: !!document.querySelector('.sheet-overlay'), lock: document.body.style.overflow,
    }));
  } catch (e) {
    dialog.error = String(e.message).slice(0, 200);
  }
  console.log('PDF dialog:', JSON.stringify(dialog));
  out.pdfDialog = dialog;
  writeJson('probe-focused-b.json', out);
  await mm.close();
  await browser.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
