import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'settlements-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required mobile width matrix (320/390/440 prioritized by the audit).
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
// Meridian mobile touch bar established by the Dev / Registration Charges /
// Refunds remediations: card titles, card row actions and settlement-owned
// link targets are held to 44px. Shared primitives (Button h-8/h-9, Input
// h-9, SearchBar h-9) stay untouched — sibling suites measure them for
// visibility and containment only.
const TOUCH = 44;
const MOBILE_H = 844;
// Long unbroken token for the D3 empty-state / textarea probes.
const LONG = 'X'.repeat(64);

// The mobile card list; the desktop table lives in the hidden lg:block wrapper.
const CARD = 'main ul.lg\\:hidden';

async function staffLogin(page: Page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}

function base32Decode(s: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function totp(secret: string): string {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const o = h[h.length - 1] & 0x0f;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1e6).toString().padStart(6, '0');
}

// ADMIN login with MFA — the settlement audit History card is ADMIN-only.
async function adminLogin(page: Page) {
  const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'admin@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
  await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}

function watchErrors(page: Page) {
  const cerrs: string[] = [];
  const perrs: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') cerrs.push(m.text().slice(0, 200));
  });
  page.on('pageerror', (e) => perrs.push(String(e).slice(0, 200)));
  return { cerrs, perrs };
}

function docOverflow(page: Page) {
  return page.evaluate(
    () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
  );
}

/**
 * D2 inner-overflow scan: any <main> element that pokes past the viewport or
 * scrolls its own content while its computed overflow-x is `visible`, unless a
 * real horizontal scroll container (overflow auto/scroll with content to
 * spare) clips it — i.e. nothing is unreachable without an inner scroll.
 */
function innerOffenders(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad: { tag: string; cls: string; right: number; selfOver: number }[] = [];
    const hasScrollableAncestor = (el: Element): boolean => {
      let p = el.parentElement;
      while (p && p !== document.body) {
        const cs = getComputedStyle(p);
        if (
          (cs.overflowX === 'auto' || cs.overflowX === 'scroll') &&
          p.scrollWidth > p.clientWidth + 1
        ) {
          return true;
        }
        p = p.parentElement;
      }
      return false;
    };
    for (const el of Array.from(document.querySelectorAll('main *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed') continue;
      const rightOver = Math.round(r.right) - vw;
      const selfOver = el.scrollWidth - el.clientWidth;
      if (rightOver > 1 && !hasScrollableAncestor(el)) {
        bad.push({
          tag: el.tagName.toLowerCase(),
          cls: (el.className || '').toString().slice(0, 60),
          right: Math.round(r.right),
          selfOver: 0,
        });
      } else if (selfOver > 1 && cs.overflowX === 'visible' && !hasScrollableAncestor(el)) {
        bad.push({
          tag: el.tagName.toLowerCase(),
          cls: (el.className || '').toString().slice(0, 60),
          right: 0,
          selfOver,
        });
      }
      if (bad.length >= 8) break;
    }
    return bad;
  });
}

async function touchBox(el: Locator) {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
}

async function inViewport(el: Locator) {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1;
  });
}

/** Dialog panel must sit fully inside the viewport with no inner x-overflow. */
async function expectContained(dlg: Locator, w: number, h: number) {
  const panel = dlg.locator('.sheet-panel').first();
  const g = await panel.boundingBox();
  expect(g, 'dialog panel must render').not.toBeNull();
  expect(g!.x, 'panel left').toBeGreaterThanOrEqual(-1);
  expect(g!.x + g!.width, 'panel right').toBeLessThanOrEqual(w + 1);
  expect(g!.y, 'panel top').toBeGreaterThanOrEqual(-1);
  expect(g!.y + g!.height, 'panel bottom').toBeLessThanOrEqual(h + 1);
  const overflowX = await panel.evaluate((el) => Math.max(0, el.scrollWidth - el.clientWidth));
  expect(overflowX, 'panel horizontal overflow').toBeLessThanOrEqual(1);
}

/** Portalled listbox must sit fully inside the viewport. */
async function expectInside(el: Locator, w: number, h: number) {
  const g = await el.boundingBox();
  expect(g, 'popup must render').not.toBeNull();
  expect(g!.x, 'popup left').toBeGreaterThanOrEqual(-1);
  expect(g!.x + g!.width, 'popup right').toBeLessThanOrEqual(w + 1);
  expect(g!.y, 'popup top').toBeGreaterThanOrEqual(-1);
  expect(g!.y + g!.height, 'popup bottom').toBeLessThanOrEqual(h + 1);
}

async function firstDetailsHref(page: Page) {
  const href = await page
    .locator(`${CARD} a[href^="/financial/settlements/"]`)
    .first()
    .getAttribute('href');
  expect(href, 'card Details link must carry a settlement href').toBeTruthy();
  return href!;
}

/**
 * Settlement balance summary geometry (FinancialSummary → container-query grid).
 *
 * `wrapped` proves the summary grid sits inside an `@container` wrapper, so its
 * columns follow the card's own width rather than the viewport; `columns` is the
 * rendered column count; `collisions` lists label/amount pairs that overlap.
 * Regression guard for the desktop `lg` column, where the label box used to
 * collapse to 0px (min-w-0 + shrink-0 amount) and the amount painted on top of
 * the label. Also pins the column count so the summary keeps three columns
 * wherever the card actually has room.
 */
async function summaryGeometry(page: Page) {
  return page.evaluate(() => {
    // The whole detail page is itself a grid (`grid-cols-1 gap-5 lg:grid-cols-3`)
    // and it *contains* "Total payable", so match the inner grid, not the page.
    const candidates = Array.from(document.querySelectorAll('main .grid')).filter((g) =>
      /Total payable/.test(g.textContent || '')
    );
    const summary =
      candidates.find((g) => {
        const p = g.parentElement;
        return !!p && getComputedStyle(p).containerType === 'inline-size';
      }) ??
      // Pre-fix fallback: no container-query wrapper anywhere, so take the
      // innermost match and report its real columns/collisions.
      candidates.find((g) => !candidates.some((o) => o !== g && g.contains(o))) ??
      null;
    const container = summary?.parentElement ?? null;
    const wrapped = !!container && getComputedStyle(container).containerType === 'inline-size';
    const columns = summary ? getComputedStyle(summary).gridTemplateColumns.split(' ').length : 0;
    const collisions: { label: string; selfOver: number; overlap: number }[] = [];
    for (const row of Array.from(summary ? summary.children : [])) {
      const label = row.querySelector('div.min-w-0 p');
      const value = row.querySelector('div.shrink-0');
      if (!label || !value) continue;
      const selfOver = label.scrollWidth - label.clientWidth;
      const overlap = Math.round(
        label.getBoundingClientRect().x + label.scrollWidth - value.getBoundingClientRect().x
      );
      if (selfOver > 1 || overlap > 0) {
        collisions.push({
          label: (label.textContent || '').trim(),
          selfOver,
          overlap,
        });
      }
    }
    return { wrapped, columns, collisions };
  });
}


test.describe('settlements mobile', () => {
  // --- D1/D2/D3/D4: card representation, geometry, data, touch targets -----
  for (const w of WIDTHS) {
    test(`mobile ${w}px — card listing, no overflow, information and 44px targets`, async ({
      browser,
    }) => {
      test.setTimeout(90000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);
      await page.goto(BASE + '/financial/settlements');
      await expect(page.locator('main h1')).toHaveText('Settlements', { timeout: 15000 });

      // Correct mobile representation: cards visible, desktop table hidden.
      const cards = page.locator(`${CARD} > li:visible`);
      expect(await cards.count(), 'mobile cards must render').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'desktop table hidden on mobile').toBe(
        0
      );

      // Geometry: no document overflow, no inaccessible inner overflow.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'inner overflow offenders').toEqual([]);

      // Every meaningful field of the first card is present. Labels render
      // through CSS text-transform, so innerText comes back uppercased.
      const card = cards.first();
      const text = (await card.innerText()).replace(/\s+/g, ' ').toLowerCase();
      expect(text, 'BMR identifier').toContain('bmr ');
      expect(text, 'customer label').toContain('customer');
      expect(text, 'total paid label').toContain('total paid (net)');
      expect(text, 'total payable label').toContain('total payable');
      expect(text, 'amounts render with taka symbol').toContain('৳');

      // Action + entity targets clear the 44px bar (pre-fix: Details 71×36,
      // card title 59×19 — live probe tests/settlements-audit/analyze-probe).
      const details = card.getByRole('link', { name: 'Details' });
      await expect(details, 'Details link visible').toBeVisible();
      const dBox = await touchBox(details);
      expect(dBox.h, 'Details height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(dBox.w, 'Details width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const bmrLink = card.locator('a[href^="/bmrs/"]').first();
      await expect(bmrLink, 'card BMR link visible').toBeVisible();
      const bBox = await touchBox(bmrLink);
      expect(bBox.h, 'BMR link height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(bBox.w, 'BMR link width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      // Status filter trigger (44px by construction) and create entry exist.
      const status = page.getByRole('button', { name: 'Settlement status' });
      await expect(status, 'status filter trigger visible').toBeVisible();
      const sBox = await touchBox(status);
      expect(sBox.h, 'status trigger height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      await expect(
        page.getByRole('button', { name: 'New Settlement' }),
        'create entry visible on active list'
      ).toBeVisible();

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'settlements-list-320.png') });
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'settlements-list-390.png') });
      await ctx.close();
    });
  }

  test('mobile 390px — cancelled listing fields, geometry and targets', async ({ browser }) => {
    test.setTimeout(90000);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const { cerrs, perrs } = watchErrors(page);
    await staffLogin(page);
    await page.goto(BASE + '/financial/settlements?status=cancelled');
    await expect(page.locator('main h1')).toHaveText('Settlements', { timeout: 15000 });
    const cards = page.locator(`${CARD} > li:visible`);
    expect(await cards.count(), 'cancelled cards render').toBeGreaterThanOrEqual(1);
    expect(await page.locator('main table:visible').count()).toBe(0);
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    expect(await innerOffenders(page)).toEqual([]);
    const card = cards.first();
    const text = (await card.innerText()).replace(/\s+/g, ' ').toLowerCase();
    expect(text, 'BMR identifier').toContain('bmr ');
    expect(text, 'customer label').toContain('customer');
    expect(text, 'settlement date label').toContain('settlement date');
    expect(text, 'cancelled date label').toContain('cancelled');
    const details = card.getByRole('link', { name: 'Details' });
    const dBox = await touchBox(details);
    expect(dBox.h, 'Details height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
    expect(dBox.w, 'Details width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await page.screenshot({ path: path.join(SHOTS, 'settlements-cancelled-390.png') });
    await ctx.close();
  });


  // --- D6: status dropdown containment, dismissal, selection ---------------
  for (const w of [320, 390]) {
    test(`mobile ${w}px — status dropdown contained, dismissible, selectable`, async ({
      browser,
    }) => {
      test.setTimeout(120000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);
      await page.goto(BASE + '/financial/settlements');
      const trigger = page.getByRole('button', { name: 'Settlement status' });
      await expect(trigger).toBeVisible({ timeout: 15000 });

      await trigger.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list, 'listbox opens').toBeVisible({ timeout: 5000 });
      await expectInside(list, w, MOBILE_H);
      const options = list.getByRole('option');
      expect(await options.count(), 'two status options').toBe(2);
      for (let i = 0; i < 2; i++) {
        const oBox = await touchBox(options.nth(i));
        expect(oBox.h, `option ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'settlements-status-dropdown-390.png') });
      }

      // Escape closes.
      await page.keyboard.press('Escape');
      await expect(list, 'escape closes listbox').toHaveCount(0);

      // Outside click closes.
      await trigger.click();
      await expect(list).toBeVisible({ timeout: 5000 });
      await page.getByRole('heading', { level: 1 }).click();
      await expect(list, 'outside click closes listbox').toHaveCount(0);

      // Selection applies the filter (GET form submit) both ways.
      await trigger.click();
      await page.getByRole('option', { name: 'Cancelled settlements' }).click();
      await page.waitForURL(/status=cancelled/, { timeout: 15000 });
      await expect(page.locator('main h1')).toHaveText('Settlements');
      const cards = page.locator(`${CARD} > li:visible`);
      expect(await cards.count(), 'cancelled cards after selection').toBeGreaterThanOrEqual(1);
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);

      await page.getByRole('button', { name: 'Settlement status' }).click();
      await page.getByRole('option', { name: 'Active settlements' }).click();
      await page.waitForURL(/status=active/, { timeout: 15000 });
      await expect(page.locator('main h1')).toHaveText('Settlements');
      expect(await cards.count(), 'active cards after selection back').toBeGreaterThanOrEqual(1);

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // --- D3: long unbroken search token stays inside the empty state ---------
  for (const w of [320, 390, 440]) {
    test(`mobile ${w}px — long search token never overflows the document`, async ({ browser }) => {
      test.setTimeout(90000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);
      await page.goto(`${BASE}/financial/settlements?status=active&q=${LONG}`);
      await expect(
        page.getByText('No matching settlements', { exact: true }),
        'empty state renders'
      ).toBeVisible({ timeout: 15000 });
      // The description carries the unbroken token — pre-fix it widened the
      // document by 154px at 320 (live probe: analyze-probe.out.txt).
      const desc = page.locator('main p').filter({ hasText: LONG });
      await expect(desc, 'description with long token visible').toBeVisible();
      const g = await desc.boundingBox();
      expect(g, 'description box renders').not.toBeNull();
      expect(g!.x, 'description left edge').toBeGreaterThanOrEqual(-1);
      expect(g!.x + g!.width, 'description right edge in viewport').toBeLessThanOrEqual(w + 1);
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'inner overflow offenders').toEqual([]);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'settlements-long-query-320.png') });
      }
      await ctx.close();
    });
  }


  // --- Details surface: geometry, inner table container, View BMR ----------
  test('mobile 320px — details summary, allocations container, View BMR target', async ({
    browser,
  }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({
      viewport: { width: 320, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const { cerrs, perrs } = watchErrors(page);
    await staffLogin(page);
    await page.goto(BASE + '/financial/settlements');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const href = await firstDetailsHref(page);
    await page.goto(BASE + href);
    await expect(page.locator('main h1')).toContainText('Settlement', { timeout: 15000 });

    expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
    expect(await innerOffenders(page), 'inner overflow offenders').toEqual([]);
    // Balance summary: stacked in the narrow card, label never over the amount.
    const sum320 = await summaryGeometry(page);
    expect(sum320.wrapped, 'summary responds to its container (320)').toBe(true);
    expect(sum320.columns, 'summary columns at 320').toBe(1);
    expect(sum320.collisions, 'summary label/amount collisions').toEqual([]);
    const mainText = (await page.locator('main').innerText()).replace(/\s+/g, ' ').toLowerCase();
    expect(mainText, 'BMR identifier on details').toContain('bmr ');
    expect(mainText, 'amounts on details').toContain('৳');

    // Allocations table: may outgrow the card, but only through a real inner
    // horizontal scroll container that itself stays inside the viewport.
    const table = page.locator('main table').first();
    await expect(table, 'allocations table renders').toBeVisible({ timeout: 15000 });
    const wrap = await table.evaluate((t) => {
      const p = t.parentElement;
      const cs = p ? getComputedStyle(p) : null;
      return {
        overflowX: cs ? cs.overflowX : null,
        scrolls: p ? p.scrollWidth > p.clientWidth + 1 : false,
        right: p ? Math.round(p.getBoundingClientRect().right) : 0,
        vw: document.documentElement.clientWidth,
      };
    });
    if (wrap.scrolls) {
      expect(wrap.overflowX, 'table wrapper scrolls horizontally').toMatch(/auto|scroll/);
    }
    expect(wrap.right, 'table wrapper inside viewport').toBeLessThanOrEqual(wrap.vw + 1);

    // View BMR is a settlements-owned link target — pre-fix ~20px tall.
    const viewBmr = page.getByRole('link', { name: 'View BMR' });
    await expect(viewBmr, 'View BMR visible').toBeVisible();
    const vBox = await touchBox(viewBmr);
    expect(vBox.h, 'View BMR height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
    expect(vBox.w, 'View BMR width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
    expect((await viewBmr.getAttribute('href')) || '', 'View BMR points at the BMR').toContain(
      '/bmrs/'
    );

    // STAFF must not see the ADMIN audit history surface.
    expect(
      await page.getByText(/events for this settlement/).count(),
      'staff never sees audit history'
    ).toBe(0);

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await page.screenshot({ path: path.join(SHOTS, 'settlements-detail-320.png') });
    await ctx.close();
  });

  test('mobile 390px — details PDF dialog contained, staff permissions intact', async ({
    browser,
  }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const { cerrs, perrs } = watchErrors(page);
    await staffLogin(page);
    await page.goto(BASE + '/financial/settlements');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const href = await firstDetailsHref(page);
    await page.goto(BASE + href);
    await expect(page.locator('main h1')).toContainText('Settlement', { timeout: 15000 });
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    expect(await innerOffenders(page)).toEqual([]);

    // PDF sheet: open, contained, Escape — never generate.
    const pdfBtn = page.getByRole('button', { name: 'Generate PDF' });
    await expect(pdfBtn, 'PDF entry visible for staff').toBeVisible();
    await pdfBtn.click();
    const pdfDlg = page.locator('[role="dialog"]:has(h3:text("Generate Settlement Statement"))');
    await expect(pdfDlg, 'PDF dialog opens').toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(350);
    await expectContained(pdfDlg, 390, MOBILE_H);
    expect(await docOverflow(page), 'document overflow with dialog').toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, 'settlements-pdf-dialog-390.png') });
    await page.keyboard.press('Escape');
    await expect(pdfDlg, 'escape closes PDF dialog').toHaveCount(0, { timeout: 5000 });

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  test('mobile 390px — ADMIN sees settlement audit history', async ({ browser }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const { cerrs, perrs } = watchErrors(page);
    await adminLogin(page);
    await page.goto(BASE + '/financial/settlements');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const href = await firstDetailsHref(page);
    await page.goto(BASE + href);
    await expect(page.locator('main h1')).toContainText('Settlement', { timeout: 15000 });
    await expect(
      page.getByText(/events for this settlement/),
      'admin sees audit history card'
    ).toBeVisible({ timeout: 15000 });
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    expect(await innerOffenders(page)).toEqual([]);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await page.screenshot({ path: path.join(SHOTS, 'settlements-admin-detail-390.png') });
    await ctx.close();
  });


  // --- Create surface: picker, validation, method listbox, review dialog ----
  for (const w of [320, 390]) {
    test(`mobile ${w}px — create flow contained, validated, review safely cancelled`, async ({
      browser,
    }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);

      // Picker surface.
      await page.goto(BASE + '/financial/settlements/new');
      await expect(page.locator('main h1')).toHaveText('Early Settlement', { timeout: 15000 });
      expect(await docOverflow(page), 'picker overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'picker inner offenders').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, `settlements-create-${w}.png`) });

      // Long unbroken search token must not overflow before real search too.
      await page.getByPlaceholder(/BMR number or customer name/).fill(LONG);
      await page.getByRole('button', { name: 'Find' }).click();
      await expect(
        page.getByText('No matching active BMR or customer.'),
        'picker long-token empty state'
      ).toBeVisible({ timeout: 15000 });
      expect(await docOverflow(page), 'picker long-token overflow').toBeLessThanOrEqual(1);

      // Real search → select the known demo BMR → form renders.
      await page.getByPlaceholder(/BMR number or customer name/).fill('218');
      await page.getByRole('button', { name: 'Find' }).click();
      const result = page.locator('main ul li button').first();
      await expect(result, 'picker result row visible').toBeVisible({ timeout: 15000 });
      const rBox = await touchBox(result);
      expect(rBox.h, 'picker result height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(await docOverflow(page), 'picker results overflow').toBeLessThanOrEqual(1);
      // Picker rows: the BMR/status line must not spill into the Remaining
      // column (pre-fix at 320: 22px self-overflow, 14px visual collision).
      expect(await innerOffenders(page), 'picker results inner offenders').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, `settlements-picker-results-${w}.png`) });
      await result.click();
      await page.waitForURL(/bmr=/, { timeout: 15000 });

      // Form surface: geometry + validation gate.
      await expect(page.getByText('Total due'), 'breakdown renders').toBeVisible();
      const review = page.getByRole('button', { name: 'Review settlement' });
      await expect(review, 'review button visible').toBeVisible();
      expect(await docOverflow(page), 'form overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'form inner offenders').toEqual([]);
      // paymentDate defaults to today, so clear it first to prove the gate.
      await page.locator('input[type="date"]').evaluate((el) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(el, '');
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await expect(review, 'review disabled without payment date').toBeDisabled();
      await page.locator('input[type="date"]').fill('2026-10-05');
      await expect(review, 'review enabled with payment date').toBeEnabled();

      // Long unbroken note must not widen the document.
      await page.locator('textarea').fill(LONG);
      expect(await docOverflow(page), 'long note overflow').toBeLessThanOrEqual(1);

      // Method listbox: contained, 44px options, select, escape, outside click.
      const method = page.getByRole('button', { name: 'Settlement method' });
      await method.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list, 'method listbox opens').toBeVisible({ timeout: 5000 });
      await expectInside(list, w, MOBILE_H);
      const cash = list.getByRole('option', { name: 'Cash' });
      const bank = list.getByRole('option', { name: 'Bank' });
      expect((await touchBox(cash)).h, 'Cash option height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect((await touchBox(bank)).h, 'Bank option height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'settlements-method-dropdown-390.png') });
      }
      await bank.click();
      await expect(list, 'selection closes listbox').toHaveCount(0);
      await expect(method, 'trigger reflects selection').toContainText('Bank');
      await method.click();
      await expect(list).toBeVisible({ timeout: 5000 });
      await page.keyboard.press('Escape');
      await expect(list, 'escape closes method listbox').toHaveCount(0);
      await method.click();
      await expect(list).toBeVisible({ timeout: 5000 });
      await page.getByRole('heading', { level: 1 }).click();
      await expect(list, 'outside click closes method listbox').toHaveCount(0);


      // Review dialog: contained, footer reachable, cancel / escape / outside
      // click all dismiss it. NEVER press Confirm settlement.
      await review.click();
      const confirm = page.locator('[role="dialog"]:has(h3:text("Settle this BMR?"))');
      await expect(confirm, 'review dialog opens').toBeVisible({ timeout: 5000 });
      await page.waitForTimeout(350);
      await expectContained(confirm, w, MOBILE_H);
      expect(await docOverflow(page), 'dialog overflow').toBeLessThanOrEqual(1);
      const cancelBtn = confirm.getByRole('button', { name: 'Cancel' });
      const confirmBtn = confirm.getByRole('button', { name: 'Confirm settlement' });
      await expect(cancelBtn, 'cancel visible').toBeVisible();
      await expect(confirmBtn, 'confirm visible').toBeVisible();
      expect(await inViewport(cancelBtn), 'cancel reachable').toBe(true);
      expect(await inViewport(confirmBtn), 'confirm reachable').toBe(true);
      await page.screenshot({ path: path.join(SHOTS, `settlements-confirm-${w}.png`) });

      // Cancel closes.
      await cancelBtn.click();
      await expect(confirm, 'cancel closes dialog').toHaveCount(0, { timeout: 5000 });

      // Escape closes.
      await review.click();
      await expect(confirm).toBeVisible({ timeout: 5000 });
      await page.keyboard.press('Escape');
      await expect(confirm, 'escape closes dialog').toHaveCount(0, { timeout: 5000 });

      // Outside click closes (overlay padding leaves a clickable rim).
      await review.click();
      await expect(confirm).toBeVisible({ timeout: 5000 });
      await page.locator('.sheet-overlay').click({ position: { x: 4, y: 4 } });
      await expect(confirm, 'outside click closes dialog').toHaveCount(0, { timeout: 5000 });

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }


  // --- Tablet + desktop regression ------------------------------------------
  test('tablet 768 and desktop 1280 — representations, geometry, dialogs intact', async ({
    browser,
  }) => {
    test.setTimeout(300000);

    // 768: still the card list (lg = 1024), zero overflow.
    {
      const ctx = await browser.newContext({
        viewport: { width: 768, height: 1024 },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);
      await page.goto(BASE + '/financial/settlements');
      await expect(page.locator('main h1')).toHaveText('Settlements', { timeout: 15000 });
      expect(await page.locator(`${CARD} > li:visible`).count(), 'cards at 768').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'no table at 768').toBe(0);
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'settlements-list-768.png') });

      // Details at 768: the full-width card keeps the three-column balance
      // summary — the container query must not redesign wider layouts.
      const href768 = await firstDetailsHref(page);
      await page.goto(BASE + href768);
      await expect(page.locator('main h1')).toContainText('Settlement', { timeout: 15000 });
      const sum768 = await summaryGeometry(page);
      expect(sum768.wrapped, 'summary responds to its container (768)').toBe(true);
      expect(sum768.columns, 'summary columns at 768').toBe(3);
      expect(sum768.collisions, 'summary label/amount collisions').toEqual([]);
      expect(await docOverflow(page), 'details overflow 768').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'details inner offenders 768').toEqual([]);

      expect(cerrs, 'console errors 768').toEqual([]);
      expect(perrs, 'page errors 768').toEqual([]);
      await ctx.close();
    }

    // 1280: desktop table retained, cards hidden, geometry preserved.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);
      await page.goto(BASE + '/financial/settlements');
      await expect(page.locator('main h1')).toHaveText('Settlements', { timeout: 15000 });
      const table = page.locator('main table:visible').first();
      await expect(table, 'desktop table visible at 1280').toBeVisible({ timeout: 15000 });
      expect(await page.locator(`${CARD} > li:visible`).count(), 'cards hidden at 1280').toBe(0);
      const head = (await page.locator('main table thead').first().innerText())
        .replace(/\s+/g, ' ')
        .toLowerCase();
      expect(head, 'BMR column').toContain('bmr');
      expect(head, 'customer column').toContain('customer');
      expect(head, 'paid column').toContain('total paid');
      expect(head, 'payable column').toContain('total payable');
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      await expect(page.getByRole('button', { name: 'New Settlement' })).toBeVisible();
      await page.screenshot({ path: path.join(SHOTS, 'settlements-list-1280.png') });

      // Desktop details geometry preserved.
      const href = await firstDetailsHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1')).toContainText('Settlement', { timeout: 15000 });
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      await expect(page.getByRole('link', { name: 'View BMR' })).toBeVisible();
      // Balance summary in the narrow lg column: rows stack and the amount
      // never paints over the label — pre-fix this collided by 41px.
      const sum1280 = await summaryGeometry(page);
      expect(sum1280.wrapped, 'summary responds to its container (1280)').toBe(true);
      expect(sum1280.columns, 'summary stacks in the narrow lg column').toBe(1);
      expect(sum1280.collisions, 'summary label/amount collisions').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'settlements-detail-1280.png') });

      // Desktop create surface: picker + method listbox remain correct.
      await page.goto(BASE + '/financial/settlements/new');
      await expect(page.locator('main h1')).toHaveText('Early Settlement', { timeout: 15000 });
      await page.getByPlaceholder(/BMR number or customer name/).fill('218');
      await page.getByRole('button', { name: 'Find' }).click();
      const result = page.locator('main ul li button').first();
      await expect(result).toBeVisible({ timeout: 15000 });
      await result.click();
      await page.waitForURL(/bmr=/, { timeout: 15000 });
      const method = page.getByRole('button', { name: 'Settlement method' });
      await method.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list).toBeVisible({ timeout: 5000 });
      await expectInside(list, 1280, 800);
      await page.keyboard.press('Escape');
      await expect(list).toHaveCount(0);
      // Gate is the payment date only (form.tsx: `valid = !!paymentDate`) and it
      // defaults to today, so prove the desktop gate by clearing the date.
      const reviewDesk = page.getByRole('button', { name: 'Review settlement' });
      await expect(reviewDesk, 'review enabled by default date').toBeEnabled();
      await page.locator('input[type="date"]').evaluate((el) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(el, '');
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await expect(reviewDesk, 'review disabled without payment date').toBeDisabled();
      await page.locator('input[type="date"]').fill('2026-10-05');
      await expect(reviewDesk, 'review re-enabled with payment date').toBeEnabled();
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);

      expect(cerrs, 'console errors 1280').toEqual([]);
      expect(perrs, 'page errors 1280').toEqual([]);
      await ctx.close();
    }
  });
});

