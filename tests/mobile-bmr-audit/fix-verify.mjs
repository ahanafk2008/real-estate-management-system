// Visual + behavioural regression for the 4 confirmed BMR Accounts mobile defects.
// READ-ONLY: GET navigations, text entry into the app's own inputs, taps on
// existing controls. Nothing is written to the database.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { login, MOBILE_UA, settle } from './lib.mjs';

const ROOT = 'e:\\real-estate-management-system';
const OUT = path.join(ROOT, 'tests', 'mobile-bmr-audit');
const SHOTS = path.join(OUT, 'after-shots');
const BASE = 'http://localhost:3000';
const ID = 'a445b298-fa85-4e1b-8e1a-8c808bfe55a6';
const DETAIL = `${BASE}/bmrs/${ID}`;
const SLACK = 1; // px tolerance for layout rounding

fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
function rec(name, pass, detail = '') {
  results.push({ name, pass: !!pass, detail: String(detail) });
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}
function skip(name, why) {
  results.push({ name, pass: null, detail: why });
  console.log(`SKIP | ${name} | ${why}`);
}
async function shot(page, name, target) {
  try {
    const p = path.join(SHOTS, name);
    if (target) await target.screenshot({ path: p });
    else await page.screenshot({ path: p });
    return name;
  } catch (e) {
    console.log(`shot failed ${name}: ${e.message}`);
    return null;
  }
}

async function docWidth(page) {
  return page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    body: document.body.scrollWidth,
  }));
}
async function assertNoOverflow(page, label, vpW) {
  const w = await docWidth(page);
  const ok = w.scroll <= (vpW ?? w.client) + SLACK && w.body <= (vpW ?? w.client) + SLACK;
  rec(`no-doc-overflow [${label}]`, ok, `scrollW=${w.scroll} bodyW=${w.body} clientW=${w.client} vp=${vpW}`);
  return ok;
}
async function rectOf(page, locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height };
  });
}
const inViewport = (r, vw, vh) =>
  r.left >= -SLACK && r.top >= -SLACK && r.right <= vw + SLACK && (vh == null || r.bottom <= vh + SLACK);

async function mobilePage(browser, w, h, cookies) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: w <= 430 ? 3 : 2,
    isMobile: true,
    hasTouch: true,
    userAgent: MOBILE_UA,
    locale: 'en-US',
  });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  return { ctx, page };
}
async function desktopPage(browser, w, h, cookies) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'en-US' });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  return { ctx, page };
}

async function openDetail(page) {
  await page.goto(DETAIL, { waitUntil: 'domcontentloaded' });
  await settle(page, null, 40000);
  await page.waitForTimeout(400);
}

async function closeDialog(page) {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
}

function tabsLocator(page) {
  return page
    .locator('main div.overflow-x-auto')
    .filter({ has: page.locator('a[href*="?tab="]') })
    .first();
}

const browser = await chromium.launch({ headless: false });
let cookies = JSON.parse(fs.readFileSync(path.join(OUT, 'auth-cookies.json'), 'utf8'));

try {
  // ---------- 320x568: Defect 1 + baseline ----------
  let { ctx: mctx, page } = await mobilePage(browser, 320, 568, cookies);
  await openDetail(page);
  if (page.url().includes('/login')) {
    console.log('session expired — re-login');
    cookies = await login(browser);
    fs.writeFileSync(path.join(OUT, 'auth-cookies.json'), JSON.stringify(cookies, null, 2));
    await mctx.close();
    ({ ctx: mctx, page } = await mobilePage(browser, 320, 568, cookies));
    await openDetail(page);
  }

  await assertNoOverflow(page, 'detail 320x568 (was 572/252px overflow)', 320);
  await shot(page, 'detail-320x568.png');

  // action cluster: every control fully inside the viewport
  for (const name of ['Generate PDF', 'Record Payment', 'Settlement', 'Refund', 'More']) {
    const btn = page.getByRole('button', { name, exact: true }).or(page.getByRole('link', { name, exact: true })).first();
    if ((await btn.count()) === 0) { skip(`action in-viewport [${name}]`, 'not rendered'); continue; }
    const r = await rectOf(page, btn);
    rec(`action in-viewport [${name}]`, inViewport(r, 320, 568), JSON.stringify(r));
  }
  const moreBtn = page.getByRole('button', { name: 'More', exact: true });
  const clusterBox = await moreBtn.evaluate((el) => {
    const c = el.closest('div.flex.flex-wrap');
    const r = c.getBoundingClientRect();
    return { rows: Math.round(r.height), w: Math.round(r.width) };
  });
  rec('action cluster wraps at 320 (multi-row)', clusterBox.rows > 40, JSON.stringify(clusterBox));

  // ---------- Defect 2: More popover ----------
  await moreBtn.click();
  await page.waitForSelector('.popover[data-open="true"]', { timeout: 5000 });
  await page.waitForTimeout(300);
  const pop = page.locator('.popover[data-open="true"]');
  const pr = await rectOf(page, pop);
  const prVisible = await pop.evaluate((el) => getComputedStyle(el).visibility === 'visible');
  rec('More popover fully inside 320x568', inViewport(pr, 320, 568) && prVisible, JSON.stringify(pr));
  await shot(page, 'more-popover-320w.png');
  await page.mouse.click(160, 400); // outside click closes
  await page.waitForTimeout(300);

  // ---------- Defect 3: tab scroll affordance ----------
  const tabs = tabsLocator(page);
  const tInfo = await tabs.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, sl: el.scrollLeft, mask: el.style.maskImage || '' }));
  rec('tab strip horizontally scrollable at 320', tInfo.sw > tInfo.cw, JSON.stringify(tInfo));
  const readMask = () => tabs.evaluate((el) => el.style.maskImage || '');
  const m0 = await readMask();
  // Serialized inline styles normalize #000 → rgb(0, 0, 0); match stop structure.
  rec('tabs mask at start (fade right only)', /to right/.test(m0) && !/to left/.test(m0) && !/20px, rgb/.test(m0), m0);
  await shot(page, 'tabs-start.png', tabs);
  await tabs.evaluate((el) => { el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2; });
  await page.waitForTimeout(250);
  const mMid = await readMask();
  rec('tabs mask mid-scroll (fade both edges)', /20px, rgb\(0, 0, 0\)/.test(mMid), mMid);
  await shot(page, 'tabs-mid.png', tabs);
  await tabs.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await page.waitForTimeout(250);
  const mEnd = await readMask();
  rec('tabs mask at end (fade left only)', /to left/.test(mEnd), mEnd);
  await shot(page, 'tabs-end.png', tabs);
  await tabs.evaluate((el) => { el.scrollLeft = 0; });
  await page.waitForTimeout(200);

  // ---------- Modals / sheets at 320 (modal blowout family + Defect 4) ----------
  await page.getByRole('button', { name: 'Record Payment', exact: true }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.filter({ hasText: 'Payment information' }).first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(400);
  await assertNoOverflow(page, 'record-payment sheet open @320', 320);
  await shot(page, 'record-payment-sheet-320w.png');
  const backBtn = sheet.getByRole('button', { name: /^(Back|Previous)$/ }).first();
  const contBtn = sheet.getByRole('button', { name: 'Continue', exact: true }).first();
  const bh = (await rectOf(page, backBtn)).h;
  const ch = (await rectOf(page, contBtn)).h;
  rec('record-wizard Back >= 44px @320', bh >= 44 - 0.5, `h=${bh}`);
  rec('record-wizard Continue >= 44px @320', ch >= 44 - 0.5, `h=${ch}`);
  // stepper dropdown (evidence: wizard-stepper-dropdown-320w) — trigger is
  // identified by its aria-label, not visible text
  const stepTrigger = sheet.getByRole('button', { name: /Step 1 of 4/ }).first();
  if ((await stepTrigger.count()) > 0) {
    await stepTrigger.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
    await assertNoOverflow(page, 'wizard stepper expanded @320', 320);
    await shot(page, 'wizard-stepper-dropdown-320w.png');
    await stepTrigger.click().catch(() => {}); // collapse again
    await page.waitForTimeout(300);
  } else skip('wizard stepper dropdown @320', 'trigger not found');
  await closeDialog(page);
  await page.waitForTimeout(300);

  // Edit Financials (financial tab)
  await page.goto(`${DETAIL}?tab=financial`, { waitUntil: 'domcontentloaded' });
  await settle(page, null, 30000);
  const efBtn = page.getByRole('button', { name: 'Edit Financials', exact: true });
  if ((await efBtn.count()) > 0) {
    await efBtn.first().click();
    await page.waitForTimeout(700);
    await assertNoOverflow(page, 'edit-financials sheet open @320', 320);
    await shot(page, 'edit-financials-sheet-320w.png');
    await closeDialog(page);
  } else skip('edit-financials modal @320', 'button not found');

  // Link Property (properties tab)
  await page.goto(`${DETAIL}?tab=properties`, { waitUntil: 'domcontentloaded' });
  await settle(page, null, 30000);
  const lpBtn = page.getByRole('button', { name: 'Link Property', exact: true });
  if ((await lpBtn.count()) > 0) {
    await lpBtn.first().click();
    await page.waitForTimeout(700);
    await assertNoOverflow(page, 'link-property dialog open @320', 320);
    await shot(page, 'link-property-dialog-320w.png');
    await closeDialog(page);
  } else skip('link-property modal @320', 'button not found');

  // Dev charge add + edit (dev-charges tab)
  await page.goto(`${DETAIL}?tab=dev-charges`, { waitUntil: 'domcontentloaded' });
  await settle(page, null, 30000);
  const dcBtn = page.getByRole('button', { name: 'Add charge', exact: true });
  if ((await dcBtn.count()) > 0) {
    await dcBtn.first().click();
    await page.waitForTimeout(700);
    await assertNoOverflow(page, 'dev-charge add sheet open @320', 320);
    await shot(page, 'dev-charge-add-320w.png');
    await closeDialog(page);
  } else skip('dev-charge add modal @320', 'button not found');
  const dcEdit = page.getByRole('button', { name: /edit/i }).first();
  if ((await dcEdit.count()) > 0 && (await dcEdit.isVisible().catch(() => false))) {
    await dcEdit.click().catch(() => {});
    await page.waitForTimeout(700);
    await assertNoOverflow(page, 'dev-charge edit sheet open @320', 320);
    await shot(page, 'dev-charge-edit-320w.png');
    await closeDialog(page);
  } else skip('dev-charge edit modal @320', 'row edit button not found');

  // ---------- Defect 4: cancel form + confirm dialog ----------
  await page.goto(`${BASE}/bmrs/${ID}/cancel`, { waitUntil: 'domcontentloaded' });
  await settle(page, null, 30000);
  await assertNoOverflow(page, 'cancel page @320', 320);
  const cb = page.getByRole('button', { name: 'Cancel BMR', exact: true }).first();
  const cbh = (await rectOf(page, cb)).h;
  rec('cancel-form Cancel BMR >= 44px @320', cbh >= 44 - 0.5, `h=${cbh}`);
  await shot(page, 'cancel-form-320w.png');
  await page.getByLabel(/Cancellation reason/).fill('Mobile touch-target verification only — not submitted.');
  await cb.click();
  await page.waitForTimeout(600);
  const cd = page.getByRole('dialog');
  if ((await cd.count()) > 0) {
    await assertNoOverflow(page, 'cancel confirm dialog open @320', 320);
    await shot(page, 'cancel-confirm-dialog-320w.png');
    await closeDialog(page); // Escape closes — never confirms
  } else skip('cancel confirm dialog @320', 'dialog did not open');

  // ---------- Defect 4: create wizard (Find customer step) ----------
  await page.goto(`${BASE}/bmrs/new`, { waitUntil: 'domcontentloaded' });
  await settle(page, null, 30000);
  await assertNoOverflow(page, 'create wizard @320', 320);
  const findBtn = page.getByRole('button', { name: /^(Find|Searching…)$/ }).first();
  const nBack = page.getByRole('button', { name: 'Back', exact: true }).first();
  const nCont = page.getByRole('button', { name: 'Continue', exact: true }).first();
  if ((await findBtn.count()) > 0) {
    const fh = (await rectOf(page, findBtn)).h;
    rec('create-wizard Find >= 44px @320', fh >= 44 - 0.5, `h=${fh}`);
    const bh2 = (await rectOf(page, nBack)).h;
    const ch2 = (await rectOf(page, nCont)).h;
    rec('create-wizard Back >= 44px @320', bh2 >= 44 - 0.5, `h=${bh2}`);
    rec('create-wizard Continue >= 44px @320', ch2 >= 44 - 0.5, `h=${ch2}`);
    await shot(page, 'create-wizard-320w.png');
  } else skip('create-wizard touch targets @320', 'Find button not found');

  // ---------- Stress: long unbroken names ----------
  await openDetail(page);
  const stress = await page.evaluate(() => {
    const before = document.documentElement.scrollWidth;
    const long = 'MuhammadAbdulQuddusAlMamunChowdhury'.repeat(3); // 105 chars unbroken
    const h1 = document.querySelector('main h1');
    if (h1) h1.textContent = long;
    const serif = document.querySelectorAll('main .font-serif');
    serif.forEach((el, i) => { if (i < 4) el.textContent = `${long}${i}`; });
    return { before, after: document.documentElement.scrollWidth, mutated: (h1 ? 1 : 0) + Math.min(4, serif.length) };
  });
  rec('stress long names @320 no overflow', stress.after <= 320 + SLACK, JSON.stringify(stress));
  await shot(page, 'stress-long-names-320w.png');

  await mctx.close();

  // ---------- Width sweep ----------
  const SWEEP = [
    [320, 568], [320, 640], [360, 740], [390, 844], [412, 915], [430, 932], [480, 960],
    [540, 960], [568, 320], [640, 360], [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080],
  ];
  for (const [w, h] of SWEEP) {
    const ctx = await browser.newContext({
      viewport: { width: w, height: h },
      isMobile: w <= 640,
      hasTouch: w <= 640,
      userAgent: w <= 640 ? MOBILE_UA : undefined,
      locale: 'en-US',
    });
    await ctx.addCookies(cookies);
    const p = await ctx.newPage();
    try {
      await p.goto(DETAIL, { waitUntil: 'domcontentloaded' });
      await settle(p, null, 30000);
      const dw = await docWidth(p);
      const ok = dw.scroll <= w + SLACK && dw.body <= w + SLACK;
      rec(`no-doc-overflow [sweep ${w}x${h}]`, ok, `scrollW=${dw.scroll} bodyW=${dw.body}`);
    } catch (e) {
      rec(`no-doc-overflow [sweep ${w}x${h}]`, false, e.message);
    }
    await ctx.close();
  }

  // ---------- Desktop 1920x1080: preserve existing behaviour ----------
  const { ctx: dctx, page: dp } = await desktopPage(browser, 1920, 1080, cookies);
  await dp.goto(DETAIL, { waitUntil: 'domcontentloaded' });
  await settle(dp, null, 40000);
  await dp.waitForTimeout(400);
  await assertNoOverflow(dp, 'detail 1920x1080', 1920);
  const dMore = dp.getByRole('button', { name: 'More', exact: true });
  const dCluster = await dMore.evaluate((el) => {
    const c = el.closest('div.flex.flex-wrap');
    return { h: Math.round(c.getBoundingClientRect().height) };
  });
  rec('desktop action cluster stays single row', dCluster.h <= 36, JSON.stringify(dCluster));
  await shot(dp, 'detail-1920x1080.png');

  // tabs: no mask at desktop (row fits)
  const dTabs = tabsLocator(dp);
  const dMask = await dTabs.evaluate((el) => el.style.maskImage || '');
  rec('desktop tabs have no mask (row fits)', dMask === '', `mask="${dMask}"`);

  // More popover desktop: default right-0 anchoring, no inline override
  await dMore.click();
  await dp.waitForSelector('.popover[data-open="true"]', { timeout: 5000 });
  await dp.waitForTimeout(300);
  const dPop = dp.locator('.popover[data-open="true"]');
  const dStyle = await dPop.evaluate((el) => ({ left: el.style.left, right: el.style.right, top: el.style.top }));
  const dTrigger = await rectOf(dp, dMore);
  const dPR = await rectOf(dp, dPop);
  rec('desktop More popover keeps default anchoring', dStyle.left === '' && dStyle.right === '' && dStyle.top === '', JSON.stringify(dStyle));
  rec('desktop More popover right-aligned to trigger', Math.abs(dPR.right - dTrigger.right) <= 2, JSON.stringify({ pop: dPR, trigger: dTrigger }));
  await shot(dp, 'more-popover-1920w.png');
  await dp.mouse.click(400, 500);
  await dp.waitForTimeout(300);

  // desktop sm+ sizing: wizard buttons back to 36px
  await dp.getByRole('button', { name: 'Record Payment', exact: true }).first().click();
  const dSheet = dp.getByRole('dialog');
  await dSheet.filter({ hasText: 'Payment information' }).first().waitFor({ timeout: 20000 });
  await dp.waitForTimeout(400);
  const dhBack = (await rectOf(dp, dSheet.getByRole('button', { name: /^(Back|Previous)$/ }).first())).h;
  const dhCont = (await rectOf(dp, dSheet.getByRole('button', { name: 'Continue', exact: true }).first())).h;
  rec('desktop wizard Back restores 36px', Math.abs(dhBack - 36) <= 0.5, `h=${dhBack}`);
  rec('desktop wizard Continue restores 36px', Math.abs(dhCont - 36) <= 0.5, `h=${dhCont}`);
  await shot(dp, 'record-payment-sheet-1920w.png');
  await closeDialog(dp);
  await dctx.close();

  // ---------- 768x1024 mid-width: single-row cluster ----------
  const { ctx: tctx, page: tp } = await desktopPage(browser, 768, 1024, cookies);
  await tp.goto(DETAIL, { waitUntil: 'domcontentloaded' });
  await settle(tp, null, 30000);
  const tCluster = await tp.getByRole('button', { name: 'More', exact: true }).evaluate((el) => {
    const c = el.closest('div.flex.flex-wrap');
    return Math.round(c.getBoundingClientRect().height);
  });
  rec('tablet 768 action cluster single row', tCluster <= 36, `h=${tCluster}`);
  await shot(tp, 'detail-768x1024.png');
  await tctx.close();
} catch (e) {
  rec('script completed without crash', false, e.stack || e.message);
} finally {
  await browser.close().catch(() => {});
  const summary = {
    pass: results.filter((r) => r.pass === true).length,
    fail: results.filter((r) => r.pass === false).length,
    skip: results.filter((r) => r.pass === null).length,
    results,
  };
  fs.writeFileSync(path.join(OUT, 'after-verify-results.json'), JSON.stringify(summary, null, 1));
  console.log(`\nDONE pass=${summary.pass} fail=${summary.fail} skip=${summary.skip}`);
  process.exit(summary.fail > 0 ? 1 : 0);
}

