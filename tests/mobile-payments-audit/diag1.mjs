// Diagnostic probe (read-only) to classify sweep problems:
//  1) list row click timeout (listToDetail),  2) dialogs after Escape,
//  3) which element payFormFactsFn.listbox actually measures,
//  4) stepper DOM on landscape >=640px widths.
// Writes tests/mobile-payments-audit/diag1.json (stdout capture is unreliable).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT, PAY_ACTIVE_CHEQUE, BMR_ACTIVE } from './lib.mjs';
import { payFormFactsFn, payDialogFactsFn } from './probe.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const out = {};

// ---- 1+2+3 @ 390x844 ----
{
  const ctx = await mobileCtx(browser, cookies, 390, 844);
  const page = await ctx.newPage();

  // 1. List rows
  await page.goto(BASE + '/financial/payments', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Payments');
  await page.waitForTimeout(600);
  out.rows = await page.evaluate(() => {
    const els = [...document.querySelectorAll('main ul li a')];
    const r0 = els[0] ? els[0].getBoundingClientRect() : null;
    const at = r0 ? document.elementFromPoint(Math.min(r0.left + r0.width / 2, innerWidth - 2), Math.min(r0.top + r0.height / 2, innerHeight - 2)) : null;
    return {
      liACount: els.length,
      liCount: document.querySelectorAll('main ul li').length,
      first3: els.slice(0, 3).map((a) => { const r = a.getBoundingClientRect(); return { href: a.getAttribute('href'), cls: String(a.className).slice(0, 70), rect: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } }; }),
      elementAtFirstCenter: at ? { tag: at.tagName, cls: String(at.className).slice(0, 70), role: at.getAttribute('role'), related: at === els[0] || els[0].contains(at) || at.contains(els[0]) } : null,
      liHtml: document.querySelector('main ul li') ? String(document.querySelector('main ul li').outerHTML).slice(0, 400) : null,
    };
  });
  try {
    await page.locator('main ul li a').first().click({ timeout: 6000 });
    out.rows.clickResult = 'ok';
  } catch (e) { out.rows.clickResult = String(e).split('\n')[0].slice(0, 160); }
  out.rows.urlAfterClick = page.url();

  // 2. Dialog lifecycle on the CHEQUE detail page
  await page.goto(BASE + `/financial/payments/${PAY_ACTIVE_CHEQUE}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, null);
  await page.waitForTimeout(500);
  out.dlgBaseline = await page.evaluate(payDialogFactsFn);
  const btn = page.getByRole('button', { name: 'Bounce cheque' }).first();
  try { await btn.click({ timeout: 8000 }); } catch {
    await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((x) => /Bounce cheque/.test(x.textContent || '')); if (b) b.click(); });
  }
  await page.waitForTimeout(600);
  out.dlgOpen = await page.evaluate(payDialogFactsFn);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  out.dlgAfterEscape = await page.evaluate(payDialogFactsFn);
  out.dlgVisibleAfterEscape = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].filter((d) => {
    const s = getComputedStyle(d); return s.display !== 'none' && s.visibility !== 'hidden' && d.getBoundingClientRect().width > 1;
  }).map((d) => ({ state: d.getAttribute('data-state'), inert: d.hasAttribute('inert'), title: (d.querySelector('h3') || {}).textContent, ariaHidden: d.getAttribute('aria-hidden'), w: Math.round(d.getBoundingClientRect().width) })));

  // 3. Method dropdown: candidates + what the probe measures
  await page.goto(BASE + `/financial/payments/new?bmr=${BMR_ACTIVE}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Record Payment');
  await page.waitForTimeout(500);
  await page.locator('main button[aria-label="Method"]').first().click({ timeout: 8000 });
  await page.waitForTimeout(400);
  out.listboxCandidates = await page.evaluate(() => [...document.querySelectorAll('[role="listbox"], [role="menu"]')].map((el, i) => {
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return {
      i, role: el.getAttribute('role'), aria: el.getAttribute('aria-label'), id: el.id,
      inMain: !!el.closest('main'), display: s.display, ariaHidden: el.getAttribute('aria-hidden'),
      rect: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      li: el.querySelectorAll('li').length, opt: el.querySelectorAll('[role="option"]').length,
      texts: [...el.querySelectorAll('li, [role="option"]')].slice(0, 5).map((o) => (o.textContent || '').trim().slice(0, 24)),
    };
  }));
  out.probeListbox = (await page.evaluate(payFormFactsFn)).listbox;

  await ctx.close();
}

// ---- 4. Landscape stepper @ 640x360 ----
{
  const ctx = await mobileCtx(browser, cookies, 640, 360);
  const page = await ctx.newPage();
  await page.goto(BASE + `/financial/payments/new?bmr=${BMR_ACTIVE}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Record Payment');
  await page.waitForTimeout(600);
  const f = await page.evaluate(payFormFactsFn);
  out.landscape640 = {
    stepNav: f.stepNav,
    stepList: f.stepList,
    stepHeading: f.stepHeading,
    headings: f.headings,
    ariaStepEls: await page.evaluate(() => [...document.querySelectorAll('[aria-label]')].filter((el) => /Step \d+ of \d+/.test(el.getAttribute('aria-label') || '')).map((el) => {
      const s = getComputedStyle(el); const r = el.getBoundingClientRect();
      return { tag: el.tagName, aria: el.getAttribute('aria-label').slice(0, 70), display: s.display, w: Math.round(r.width), h: Math.round(r.height) };
    })),
    olTexts: await page.evaluate(() => [...document.querySelectorAll('main ol')].map((ol) => ({ display: getComputedStyle(ol).display, text: (ol.innerText || '').replace(/\s+/g, ' ').slice(0, 90) }))),
  };
  await ctx.close();
}

fs.writeFileSync(path.join(OUT, 'diag1.json'), JSON.stringify(out, null, 1));
await browser.close();

