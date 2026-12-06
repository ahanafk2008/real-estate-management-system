// BMR detail mobile section navigation — verification.
// Replaces the horizontally swipeable tab rail with a single Meridian dropdown
// below the lg breakpoint. READ-ONLY: GET navigations + taps; nothing is
// written to the database.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { login, MOBILE_UA, settle, BASE } from '../mobile-bmr-audit/lib.mjs';

const OUT = path.join('e:\\real-estate-management-system', 'tests', 'bmr-mobile-nav');
const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const SLACK = 1; // px tolerance for layout rounding

/** BMR under test — discovered from the BMR Accounts list. */
let ID = null;

const SECTIONS = [
  { key: 'overview', mobile: 'Overview' },
  { key: 'properties', mobile: 'Properties' },
  { key: 'financial', mobile: 'Financial' },
  { key: 'installments', mobile: 'Installments' },
  { key: 'payments', mobile: 'Payments' },
  { key: 'dev-charges', mobile: 'Development Charges' },
  { key: 'registration-charges', mobile: 'Registration Charges' },
  { key: 'land-registration', mobile: 'Land Registration' },
  { key: 'refunds', mobile: 'Refunds' },
  { key: 'ownership', mobile: 'Ownership' },
  { key: 'documents', mobile: 'Documents' },
  { key: 'audit', mobile: 'Activity' },
];
const GROUPS = ['Account', 'Financial', 'Ownership & Registration', 'Records'];

const results = [];
function rec(name, pass, detail = '') {
  results.push({ name, pass: !!pass, detail: String(detail) });
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}
async function shot(page, name) {
  const p = path.join(SHOTS, name);
  await page.screenshot({ path: p });
  return name;
}
async function docWidths(page) {
  return page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    body: document.body.scrollWidth,
  }));
}
async function assertNoOverflow(page, label, vpW) {
  const w = await docWidths(page);
  const ok = w.scroll <= (vpW ?? w.client) + SLACK && w.body <= (vpW ?? w.client) + SLACK;
  rec(`[${label}] no horizontal doc overflow`, ok, `scrollW=${w.scroll} bodyW=${w.body} clientW=${w.client}`);
  return ok;
}
const trigger = (page) => page.getByRole('button', { name: 'BMR section', exact: true });
const listbox = (page) => page.getByRole('listbox', { name: 'BMR section options' });
/* The horizontal rail only — scoped to the scrollable strip so the More-menu
   deep links (?tab=properties / ?tab=payments) are never counted. */
const railLinks = (page) => page.locator('main div.overflow-x-auto a[href*="?tab="]');

async function countVisible(locator) {
  const n = await locator.count();
  let visible = 0;
  for (let i = 0; i < n; i += 1) {
    if (await locator.nth(i).isVisible()) visible += 1;
  }
  return { total: n, visible };
}

async function mobileCtx(browser, cookies, w, h) {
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

async function openDetail(page, query = '') {
  await page.goto(`${BASE}/bmrs/${ID}${query}`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'BMR', 40000);
  await page.waitForTimeout(250);
}

/** Opens the mobile dropdown and returns its bounding box. */
async function openDropdown(page, label) {
  await trigger(page).click();
  const lb = listbox(page);
  await lb.waitFor({ state: 'visible', timeout: 6000 });
  await page.waitForTimeout(120);
  return { lb, box: await lb.boundingBox() };
}

async function selectSection(page, mobileLabel) {
  const lb = listbox(page);
  await lb.getByRole('option', { name: mobileLabel, exact: true }).click();
  await page.waitForTimeout(150);
}

/** Full requirements sweep on one mobile viewport. */
async function runMobile(browser, cookies, label, w, h, opts = {}) {
  const { ctx, page } = await mobileCtx(browser, cookies, w, h);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  try {
    await openDetail(page);

    // -------- Trigger: present, touch-sized, shows the current section -----
    const t = trigger(page);
    rec(`[${label}] dropdown trigger visible`, await t.isVisible());
    const tr = await t.boundingBox();
    rec(`[${label}] trigger height >= 44px`, !!tr && tr.height >= 44 - SLACK, `h=${tr?.height}`);
    const label0 = (await t.innerText()).trim();
    rec(`[${label}] trigger shows current section (Overview)`, label0 === 'Overview', `text="${label0}"`);

    // -------- No horizontal rail / no horizontal scroll -----
    const rail = await countVisible(railLinks(page));
    rec(`[${label}] no visible horizontal tab rail`, rail.visible === 0, `visible=${rail.visible}/${rail.total}`);
    await assertNoOverflow(page, label, w);

    // -------- Open: viewport-clamped, grouped, all 12 sections -----
    const { lb, box } = await openDropdown(page, label);
    const clamped =
      !!box && box.x >= -SLACK && box.y >= -SLACK && box.x + box.width <= w + SLACK && box.y + box.height <= h + SLACK;
    rec(`[${label}] dropdown clamped inside viewport`, clamped, JSON.stringify(box));
    const optCount = await lb.getByRole('option').count();
    rec(`[${label}] all 12 sections listed`, optCount === 12, `count=${optCount}`);
    for (const g of GROUPS) {
      const found = await lb.getByRole('group', { name: g, exact: true }).count();
      rec(`[${label}] group "${g}" rendered`, found === 1, `count=${found}`);
    }
    rec(
      `[${label}] selected option marked aria-selected`,
      (await lb.getByRole('option', { name: 'Overview', exact: true }).getAttribute('aria-selected')) === 'true'
    );
    if (opts.shotOpen) await shot(page, `mobile-${w}-${h}-open.png`);
    await page.keyboard.press('Escape');
    await lb.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
    rec(`[${label}] Escape closes the dropdown`, (await listbox(page).count()) === 0);

    // -------- Select sections -> existing ?tab= routing -----
    /* Start on the last section so every sweep selection — including Overview —
       is a real navigation (re-selecting the current section only closes the
       list, by design). */
    await openDetail(page, '?tab=audit');
    const sweep = opts.fullSweep ? SECTIONS : [SECTIONS[5], SECTIONS[10], SECTIONS[11]];
    for (const section of sweep) {
      await openDropdown(page, label);
      await selectSection(page, section.mobile);
      await page.waitForURL(new RegExp(`[?&]tab=${section.key}\\b`), { timeout: 30000 });
      await settle(page, 'BMR', 40000);
      await page.waitForTimeout(150);
      const shown = (await trigger(page).innerText()).trim();
      rec(
        `[${label}] select "${section.mobile}" -> ?tab=${section.key}`,
        shown === section.mobile,
        `url=${new URL(page.url()).search} trigger="${shown}"`
      );
      rec(`[${label}] list closed after selecting ${section.key}`, (await listbox(page).count()) === 0);
    }
  } catch (e) {
    rec(`[${label}] script completed without crash (part 1)`, false, e.stack || e.message);
    await ctx.close();
    return;
  }

  try {
    // -------- Direct URLs still work -----
    for (const section of [SECTIONS[5], SECTIONS[7], SECTIONS[11], SECTIONS[0]]) {
      const query = `?tab=${section.key}`;
      await openDetail(page, query);
      const shown = (await trigger(page).innerText()).trim();
      rec(`[${label}] direct URL ${query} shows "${section.mobile}"`, shown === section.mobile, `trigger="${shown}"`);
    }
    // Unknown tab falls back to the existing overview behavior.
    await openDetail(page, '?tab=does-not-exist');
    const fallback = (await trigger(page).innerText()).trim();
    rec(`[${label}] unknown ?tab= falls back to Overview`, fallback === 'Overview', `trigger="${fallback}"`);

    // -------- Back / Forward -----
    await openDetail(page);
    await openDropdown(page, label);
    await selectSection(page, 'Ownership');
    await page.waitForURL(/tab=ownership/, { timeout: 30000 });
    await settle(page, 'BMR', 40000);
    await openDropdown(page, label);
    await selectSection(page, 'Documents');
    await page.waitForURL(/tab=documents/, { timeout: 30000 });
    await settle(page, 'BMR', 40000);

    await page.goBack();
    await settle(page, 'BMR', 40000);
    await page.waitForTimeout(200);
    rec(
      `[${label}] Back returns to ownership`,
      /tab=ownership/.test(page.url()) && (await trigger(page).innerText()).trim() === 'Ownership',
      `url=${new URL(page.url()).search}`
    );
    await page.goBack();
    await settle(page, 'BMR', 40000);
    await page.waitForTimeout(200);
    rec(
      `[${label}] Back returns to overview`,
      !/tab=/.test(page.url()) && (await trigger(page).innerText()).trim() === 'Overview',
      `url=${new URL(page.url()).search}`
    );
    await page.goForward();
    await settle(page, 'BMR', 40000);
    await page.waitForTimeout(200);
    rec(
      `[${label}] Forward returns to ownership`,
      /tab=ownership/.test(page.url()) && (await trigger(page).innerText()).trim() === 'Ownership',
      `url=${new URL(page.url()).search}`
    );

    // -------- Keyboard + outside click -----
    /* Land on Overview first so the highlight order is deterministic: opening
       highlights the current section (Overview, index 0), ArrowDown moves to
       Properties, Enter confirms. */
    await openDetail(page);
    const kt = trigger(page);
    await kt.focus();
    await page.keyboard.press('Enter');
    await listbox(page).waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('ArrowDown'); // highlight Properties
    await page.keyboard.press('Enter');
    await page.waitForURL(/tab=properties/, { timeout: 30000 });
    await settle(page, 'BMR', 40000);
    rec(`[${label}] keyboard ArrowDown+Enter selects Properties`, /tab=properties/.test(page.url()));

    /* Outside tap: the portalled list starts at the content's left edge (x=16),
       so a tap in the page's left gutter at the bottom of the screen always
       lands outside it and on inert page space (no header controls, no links). */
    await openDropdown(page, label);
    const viewport = page.viewportSize();
    await page.mouse.click(8, (viewport?.height ?? h) - 8);
    await page.waitForTimeout(250);
    rec(`[${label}] outside tap closes the dropdown`, (await listbox(page).count()) === 0);
    rec(`[${label}] no console/page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    rec(`[${label}] script completed without crash (part 2)`, false, e.stack || e.message);
  } finally {
    await ctx.close();
  }
}

/** Desktop (>=1024px): the existing rail must be untouched. */
async function runDesktop(browser, cookies, label, w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'en-US' });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  try {
    await openDetail(page);
    rec(`[${label}] mobile dropdown hidden`, !(await trigger(page).isVisible()));
    const rail = await countVisible(railLinks(page));
    rec(`[${label}] tab rail visible with 12 links`, rail.visible === 12, `visible=${rail.visible}/${rail.total}`);
    const keys = await railLinks(page).evaluateAll((els) =>
      els.map((e) => new URL(e.href).searchParams.get('tab'))
    );
    rec(
      `[${label}] rail hrefs unchanged`,
      JSON.stringify(keys) === JSON.stringify(SECTIONS.map((s) => s.key)),
      JSON.stringify(keys)
    );
    const current = await page.locator('main a[aria-current="page"]').first().getAttribute('href');
    rec(`[${label}] active tab marked aria-current`, /tab=overview/.test(current || ''), `href=${current}`);
    await assertNoOverflow(page, label, w);
    await page.locator('main div.overflow-x-auto a[href*="?tab=payments"]').first().click();
    await page.waitForURL(/tab=payments/, { timeout: 30000 });
    await settle(page, 'BMR', 40000);
    const activeNow = await page.locator('main a[aria-current="page"]').first().getAttribute('href');
    rec(`[${label}] rail click still navigates`, /tab=payments/.test(activeNow || ''), `href=${activeNow}`);
    if (label.includes('1280')) await shot(page, 'desktop-1280.png');
  } catch (e) {
    rec(`[${label}] script completed without crash`, false, e.stack || e.message);
  } finally {
    await ctx.close();
  }
}

/** 768px tablet: below the lg breakpoint, so the dropdown replaces the rail. */
async function runTablet(browser, cookies) {
  const { ctx, page } = await mobileCtx(browser, cookies, 768, 1024);
  try {
    await openDetail(page);
    rec('[tablet-768] dropdown visible', await trigger(page).isVisible());
    const rail = await countVisible(railLinks(page));
    rec('[tablet-768] horizontal rail hidden', rail.visible === 0, `visible=${rail.visible}/${rail.total}`);
    await assertNoOverflow(page, 'tablet-768', 768);
  } catch (e) {
    rec('[tablet-768] script completed without crash', false, e.stack || e.message);
  } finally {
    await ctx.close();
  }
}

// ------------------------------- Main flow --------------------------------
const VIEWPORTS = [
  { label: '320x568', w: 320, h: 568, fullSweep: true, shotOpen: true },
  { label: '360x640', w: 360, h: 640, shotOpen: true },
  { label: '375x667', w: 375, h: 667 },
  { label: '390x844', w: 390, h: 844, fullSweep: true, shotOpen: true },
  { label: '393x852-iPhone16', w: 393, h: 852, shotOpen: true },
  { label: '402x874-iPhone16Pro', w: 402, h: 874 },
  { label: '428x926-iPhone16ProMax', w: 428, h: 926 },
  { label: '430x932', w: 430, h: 932, shotOpen: true },
  { label: '440x956-iPhone18Pro-target', w: 440, h: 956 },
];

const browser = await chromium.launch({ headless: true });
try {
  const cookies = await login(browser);

  // Discover a BMR id from the list page (any seeded BMR works — the section
  // navigation is identical for all of them).
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/bmrs`, { waitUntil: 'domcontentloaded' });
  await settle(page, 'BMR', 40000);
  await page.waitForTimeout(300);
  ID = await page.locator('main a[href^="/bmrs/"]').evaluateAll((els) => {
    const re = /^\/bmrs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
    for (const el of els) {
      const m = re.exec(el.getAttribute('href') || '');
      if (m) return m[1];
    }
    return null;
  });
  await ctx.close();
  rec('BMR id discovered', !!ID, ID || 'none');
  if (!ID) throw new Error('no BMR id found on /bmrs');

  for (const vp of VIEWPORTS) {
    await runMobile(browser, cookies, vp.label, vp.w, vp.h, vp);
  }
  await runTablet(browser, cookies);
  await runDesktop(browser, cookies, 'desktop-1280x800', 1280, 800);
  await runDesktop(browser, cookies, 'desktop-1920x1080', 1920, 1080);
} catch (e) {
  rec('script completed without crash', false, e.stack || e.message);
} finally {
  await browser.close().catch(() => {});
  const summary = {
    pass: results.filter((r) => r.pass === true).length,
    fail: results.filter((r) => r.pass === false).length,
    results,
  };
  fs.writeFileSync(path.join(OUT, 'verify-results.json'), JSON.stringify(summary, null, 1));
  console.log(`\nDONE pass=${summary.pass} fail=${summary.fail}`);
  process.exit(summary.fail > 0 ? 1 : 0);
}
