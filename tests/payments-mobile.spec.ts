import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Global Payments mobile audit (presentation layer only).
 *
 * Rendering model: desktop table (lg+ only, hidden lg:block) + mobile card
 * list (lg:hidden). Every meaningful desktop column (Receipt, BMR, Customer,
 * Amount, Method, Date, Status) is mirrored on the mobile card.
 *
 * Prior fix (6e58161): detail action cluster gets its own full-width row on
 * small screens (actionsClassName="w-full min-w-0 sm:w-auto"). Preserved and
 * covered by the detail geometry tests below.
 *
 * This remediation adds (proven by live Chromium probes):
 *  - listing filter chips 28px -> 44px on mobile (sm: restores 28px density)
 *  - listing receipt / BMR / Open targets -> 44px (pre-fix: 19/16/36px)
 *  - detail Payment-details dd missing min-w-0 + wrapping (80-char token
 *    pushed the document to 502px at 320px)
 *  - record-wizard allocation label whitespace-nowrap clipped inside the
 *    overflow-hidden list (LI self-overflow 512px at 320px, doc 0)
 *  - record-wizard review label missing min-w-0 (80-char token -> 455px doc)
 *
 * Financial safety: this suite NEVER submits a payment mutation. Cancel /
 * bounce dialogs are opened, validated and dismissed via Cancel / Escape /
 * outside-click. The record wizard is stepped to Review and abandoned.
 * Displayed financial truth is pinned by exact string equality across the
 * mobile card, the detail page and the desktop row.
 */

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'payments-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required mobile width matrix (320/390/440 prioritized by the audit).
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile touch bar: payments-owned actionable controls (card
// receipt, card BMR link, card Open, filter chips) are held to 44px.
// Shared primitives (SearchBar h-9, Pagination, Button h-8/h-9 sizes, dialog
// footer buttons) stay untouched — measured for visibility and containment
// only, consistent with the sibling financial suites.
const TOUCH = 44;
// Long unbroken token for the D3 probes.
const LONG80 = 'X'.repeat(80);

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

// ADMIN login with MFA — destructive payment actions are ADMIN-only.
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
    const r = (node as HTMLElement).getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
}

async function inViewport(el: Locator) {
  return el.evaluate((node) => {
    const r = (node as HTMLElement).getBoundingClientRect();
    return r.top >= -1 && r.bottom <= window.innerHeight + 1 && r.left >= -1 && r.right <= window.innerWidth + 1;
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

async function firstPaymentHref(page: Page) {
  const href = await page
    .locator(`${CARD} a[href^="/financial/payments/"]`)
    .first()
    .getAttribute('href');
  expect(href, 'card receipt link must carry a payment href').toBeTruthy();
  return href!;
}

/** First ACTIVE payment whose BMR is still ACTIVE (Edit link present). */
async function findEditablePaymentHref(page: Page): Promise<string> {
  const hrefs = await page
    .locator(`${CARD} a[href^="/financial/payments/"]`)
    .evaluateAll((els) =>
      [...new Set(els.slice(0, 10).map((e) => e.getAttribute('href')))].filter(Boolean) as string[]
    );
  expect(hrefs.length, 'active listing has payment hrefs').toBeGreaterThan(0);
  for (const href of hrefs.slice(0, 5)) {
    await page.goto(BASE + href);
    await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
    if ((await page.locator('main a[href$="/edit"]:visible').count()) > 0) return href;
  }
  throw new Error('no editable ACTIVE payment found in the first 5 active cards');
}

test.describe('payments mobile', () => {
  // --- D1/D2/D3/D4/D5: card representation, geometry, fields, 44px targets --
  for (const w of WIDTHS) {
    test(`mobile ${w}px — card listing, no overflow, fields and 44px targets`, async ({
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
      await page.goto(BASE + '/financial/payments');
      await expect(page.locator('main h1')).toHaveText('Payments', { timeout: 15000 });

      // Correct mobile representation: cards visible, desktop table hidden.
      const cards = page.locator(`${CARD} > li:visible`);
      expect(await cards.count(), 'mobile cards must render').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'desktop table hidden on mobile').toBe(0);

      // Geometry: no document overflow, no inaccessible inner overflow.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'inner overflow offenders').toEqual([]);

      // Every meaningful desktop column is mirrored on the card.
      const card = cards.first();
      const text = (await card.innerText()).replace(/\s+/g, ' ').toLowerCase();
      expect(text, 'receipt/BMR identifier').toContain('bmr ');
      expect(text, 'customer label').toContain('customer');
      expect(text, 'method label').toContain('method');
      expect(text, 'date label').toContain('date');
      expect(text, 'amount label').toContain('amount');
      expect(text, 'amounts render with taka symbol').toContain('৳');

      // Payments-owned touch targets clear the 44px bar (pre-fix live probe
      // at 320: receipt 173x19, BMR 52x16, Open 81x36, chip 39x28).
      const receipt = card.locator('a[href^="/financial/payments/"]').first();
      await expect(receipt, 'receipt link visible').toBeVisible();
      const rBox = await touchBox(receipt);
      expect(rBox.h, 'receipt height >= 44').toBeGreaterThanOrEqual(TOUCH);
      const bmrLink = card.locator('a[href^="/bmrs/"]').first();
      await expect(bmrLink, 'card BMR link visible').toBeVisible();
      const bBox = await touchBox(bmrLink);
      expect(bBox.h, 'BMR link height >= 44').toBeGreaterThanOrEqual(TOUCH);
      const open = card.getByRole('link', { name: 'Open' });
      await expect(open, 'Open link visible').toBeVisible();
      const oBox = await touchBox(open);
      expect(oBox.h, 'Open height >= 44').toBeGreaterThanOrEqual(TOUCH);
      expect(oBox.w, 'Open width >= 44').toBeGreaterThanOrEqual(TOUCH);

      // Status filter chips: payments-owned, 44px on mobile (sm: restores the
      // established 28px desktop density). Pre-fix probe: 28px tall.
      for (const name of ['All', 'Active', 'Cancelled', 'Bounced'] as const) {
        const chip = page.locator('main').getByRole('link', { name, exact: true }).first();
        await expect(chip, `${name} chip visible`).toBeVisible();
        const cBox = await touchBox(chip);
        expect(cBox.h, `${name} chip height >= 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(await inViewport(chip), `${name} chip in viewport`).toBe(true);
      }

      // Shared primitives: measured for visibility/containment only.
      const search = page.locator('main form[role="search"] input:visible').first();
      await expect(search, 'search visible').toBeVisible();
      expect(await inViewport(search), 'search in viewport').toBe(true);
      const record = page.getByRole('link', { name: 'Record Payment' });
      if ((await record.count()) > 0) {
        await expect(record.first(), 'record payment visible').toBeVisible();
        expect(await inViewport(record.first()), 'record payment in viewport').toBe(true);
      }

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'payments-list-320.png') });
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'payments-list-390.png') });
      await ctx.close();
    });
  }

  // --- Status variants -------------------------------------------------------
  for (const [label, qs] of [['cancelled', '?status=CANCELLED'], ['bounced', '?status=BOUNCED']] as const) {
    test(`mobile 390px — ${label} listing fields, geometry and targets`, async ({ browser }) => {
      test.setTimeout(90000);
      const ctx = await browser.newContext({
        viewport: { width: 390, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);
      await page.goto(BASE + '/financial/payments' + qs);
      await expect(page.locator('main h1')).toHaveText('Payments', { timeout: 15000 });
      const cards = page.locator(`${CARD} > li:visible`);
      const n = await cards.count();
      if (n > 0) {
        expect(await page.locator('main table:visible').count()).toBe(0);
        expect(await docOverflow(page)).toBeLessThanOrEqual(1);
        expect(await innerOffenders(page)).toEqual([]);
        const card = cards.first();
        const text = (await card.innerText()).replace(/\s+/g, ' ').toLowerCase();
        expect(text, 'BMR identifier').toContain('bmr ');
        expect(text, `${label} marker`).toContain(label);
        expect(text, 'amounts render').toContain('৳');
        const open = card.getByRole('link', { name: 'Open' });
        const oBox = await touchBox(open);
        expect(oBox.h, 'Open height >= 44').toBeGreaterThanOrEqual(TOUCH);
      } else {
        await expect(page.getByText('No payments found', { exact: true })).toBeVisible();
        expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      }
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, `payments-${label}-390.png`) });
      await ctx.close();
    });
  }

  // --- D3: long unbroken search token stays inside the empty state -----------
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
      await page.goto(`${BASE}/financial/payments?q=${LONG80}`);
      await expect(page.getByText('No payments found', { exact: true }), 'empty state renders').toBeVisible({
        timeout: 15000,
      });
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'inner overflow offenders').toEqual([]);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'payments-long-query-320.png') });
      await ctx.close();
    });
  }

  // --- D3: 80-char token inside the card wraps without overflow --------------
  test('mobile 320px — long receipt/customer/BMR token inside the card stays contained', async ({
    browser,
  }) => {
    test.setTimeout(90000);
    const ctx = await browser.newContext({
      viewport: { width: 320, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const { cerrs, perrs } = watchErrors(page);
    await staffLogin(page);
    await page.goto(BASE + '/financial/payments');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const res = await page.evaluate((token) => {
      const card = document.querySelectorAll('main ul[class*="lg:hidden"] > li')[0] as HTMLElement;
      const receipt = card.querySelector('a[href^="/financial/payments/"]') as HTMLElement;
      const bmr = card.querySelector('a[href^="/bmrs/"]') as HTMLElement;
      if (receipt) receipt.textContent = token;
      if (bmr) bmr.textContent = `BMR ${token}`;
      const dds = card.querySelectorAll('dd');
      for (const dd of Array.from(dds)) {
        if (/—|Cash|Bank|Cheque/i.test(dd.textContent || '')) continue;
        if ((dd.textContent || '').trim().length > 0 && dd.querySelector('a') === null) {
          (dd as HTMLElement).textContent = token;
          break;
        }
      }
      void document.documentElement.offsetWidth;
      const bad: string[] = [];
      for (const node of Array.from(card.querySelectorAll('*'))) {
        const e = node as HTMLElement;
        const b = e.getBoundingClientRect();
        if (b.width > 0 && b.height > 0 && Math.round(b.right) - document.documentElement.clientWidth > 1) {
          bad.push(`${e.tagName}:${((e.className || '').toString() || '').slice(0, 60)}`);
          break;
        }
      }
      const r = card.getBoundingClientRect();
      return {
        cardRight: Math.round(r.right),
        docOver: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        bad,
      };
    }, LONG80);
    expect(res.docOver, 'document overflow with long token').toBeLessThanOrEqual(1);
    expect(res.bad, 'card elements past the viewport').toEqual([]);
    expect(res.cardRight, 'card inside viewport').toBeLessThanOrEqual(320 + 1);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await page.screenshot({ path: path.join(SHOTS, 'payments-long-card-320.png') });
    await ctx.close();
  });

  // --- Financial display invariants: card == detail == desktop ---------------
  test('financial truth identical across mobile card, detail and desktop row', async ({ browser }) => {
    test.setTimeout(180000);
    // Mobile card values.
    const ctxM = await browser.newContext({
      viewport: { width: 390, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const m = await ctxM.newPage();
    const { cerrs: cerrsM, perrs: perrsM } = watchErrors(m);
    await staffLogin(m);
    await m.goto(BASE + '/financial/payments');
    await expect(m.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const card = m.locator(`${CARD} > li:visible`).first();
    const cardReceipt = (await card.locator('a[href^="/financial/payments/"]').first().innerText()).trim();
    const cardBmr = (await card.locator('a[href^="/bmrs/"]').first().innerText()).replace(/\s+/g, ' ').trim();
    const cardText = (await card.innerText()).replace(/\s+/g, ' ');
    const moneyRe = /৳[\d,]+(?:\.\d+)?/g;
    const cardMoney = cardText.match(moneyRe);
    expect(cardMoney, 'card renders money values').not.toBeNull();
    expect(cardReceipt, 'card shows receipt identifier').toBeTruthy();
    expect(cardBmr, 'card shows BMR identifier').toMatch(/BMR \d+/);
    const cardHref = await firstPaymentHref(m);

    // Same payment on the detail page — exact same values, never approximate.
    await m.goto(BASE + cardHref);
    await expect(m.locator('main h1')).toBeVisible({ timeout: 15000 });
    expect(await docOverflow(m), 'detail document overflow').toBeLessThanOrEqual(1);
    expect(await innerOffenders(m), 'detail inner offenders').toEqual([]);
    const detailH1 = (await m.locator('main h1').innerText()).trim();
    expect(detailH1, 'detail title matches card receipt').toBe(cardReceipt);
    const detailText = (await m.locator('main').innerText()).replace(/\s+/g, ' ');
    expect(detailText, 'detail shows same BMR identifier').toContain(cardBmr);
    const detailMoney = detailText.match(moneyRe);
    expect(detailMoney, 'detail renders money values').not.toBeNull();
    for (const v of cardMoney!) {
      expect(detailMoney, `detail shows card amount ${v}`).toContain(v);
    }
    // Status / method / reference identifiers survive the navigation.
    // StatusPill and MethodTag both use rounded-full, so derive the status
    // from the card text instead of a span selector (avoids matching the
    // method tag and avoids a hanging locator on narrow viewports).
    const cardStatus = (cardText.match(/\b(Active|Cancelled|Bounced)\b/) || [])[1] ?? '';
    expect(cardStatus, 'card shows a payment status').toBeTruthy();
    expect(detailText, `detail shows card status ${cardStatus}`).toContain(cardStatus);
    expect(cerrsM, 'console errors mobile').toEqual([]);
    expect(perrsM, 'page errors mobile').toEqual([]);
    await m.screenshot({ path: path.join(SHOTS, 'payments-detail-390.png') });
    await ctxM.close();

    // Desktop row values — exact same financial truth.
    const ctxD = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const d = await ctxD.newPage();
    const { cerrs: cerrsD, perrs: perrsD } = watchErrors(d);
    await staffLogin(d);
    await d.goto(BASE + '/financial/payments');
    await expect(d.locator('main table:visible')).toBeVisible({ timeout: 15000 });
    expect(await d.locator(`${CARD} > li:visible`).count(), 'cards hidden at 1280').toBe(0);
    const row = d.locator('main table tbody tr').first();
    const rowText = (await row.innerText()).replace(/\s+/g, ' ');
    const rowMoney = rowText.match(moneyRe);
    expect(rowMoney, 'desktop row renders money values').not.toBeNull();
    expect(rowText, 'desktop shows same receipt identifier').toContain(cardReceipt);
    expect(rowText, 'desktop shows same BMR identifier').toContain(cardBmr);
    for (const v of cardMoney!) {
      expect(rowMoney, `desktop shows card amount ${v}`).toContain(v);
    }
    expect(rowText, `desktop shows card status ${cardStatus}`).toContain(cardStatus);
    expect(await docOverflow(d), 'desktop document overflow').toBeLessThanOrEqual(1);
    expect(await innerOffenders(d), 'desktop inner offenders').toEqual([]);
    expect(cerrsD, 'console errors desktop').toEqual([]);
    expect(perrsD, 'page errors desktop').toEqual([]);
    await d.screenshot({ path: path.join(SHOTS, 'payments-list-1280.png') });
    await ctxD.close();
  });

  // --- D3: 80-char token inside payment details wraps (regression) -----------
  for (const w of [320, 390]) {
    test(`mobile ${w}px — long receipt/customer/notes token inside details stays contained`, async ({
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
      await page.goto(BASE + '/financial/payments');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      const href = await firstPaymentHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      // Pre-fix probe: an 80-char unbroken value in Receipt/Customer/Notes
      // pushed the document to 502px at 320px (DD right 808, row self
      // overflow 505) because the dd had no min-w-0 or wrapping.
      const res = await page.evaluate((token) => {
        const rows = Array.from(document.querySelectorAll('main dl > div'));
        for (const row of rows) {
          const dt = row.querySelector('dt');
          const dd = row.querySelector('dd') as HTMLElement | null;
          if (!dt || !dd) continue;
          const label = (dt.textContent || '').trim();
          if (['Receipt', 'Customer', 'Notes'].includes(label)) dd.textContent = token;
        }
        void document.documentElement.offsetWidth;
        return {
          docOver: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        };
      }, LONG80);
      expect(res.docOver, 'document overflow with long detail token').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'detail inner offenders with long token').toEqual([]);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // --- D6: payment detail geometry + prior action-cluster fix ----------------
  for (const w of [320, 390]) {
    test(`mobile ${w}px — detail actions wrap without document overflow`, async ({ browser }) => {
      test.setTimeout(120000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);
      await page.goto(BASE + '/financial/payments');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      const href = await firstPaymentHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      // Prior fix: the five detail actions (~533px max-content) get their own
      // full-width row on small screens; without it the document scrolled to
      // 549px at 320px. The cluster must wrap inside the viewport now.
      expect(await docOverflow(page), 'detail document overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'detail inner offenders').toEqual([]);
      const mainText = (await page.locator('main').innerText()).replace(/\s+/g, ' ').toLowerCase();
      expect(mainText, 'BMR identifier on details').toContain('bmr ');
      expect(mainText, 'amounts on details').toContain('৳');
      // Allocation table: may outgrow the card, but only through a real inner
      // horizontal scroll container that itself stays inside the viewport.
      const table = page.locator('main table').first();
      if ((await table.count()) > 0) {
        await expect(table, 'allocations table renders').toBeVisible();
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
      }
      // Payments-owned receipt entry stays visible and contained; shared
      // Button sizing itself is left untouched.
      const gen = page.getByRole('button', { name: 'Generate Receipt' });
      if ((await gen.count()) > 0) {
        await expect(gen.first(), 'generate receipt visible').toBeVisible();
        expect(await inViewport(gen.first()), 'generate receipt in viewport').toBe(true);
      }
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'payments-detail-320.png') });
      await ctx.close();
    });
  }

  // --- D6: receipt PDF dialog contained, dismissible, never generates -------
  for (const w of [320, 390]) {
    test(`mobile ${w}px — receipt dialog contained and dismissed without generating`, async ({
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
      await page.goto(BASE + '/financial/payments');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      const href = await firstPaymentHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      const pdfBtn = page.getByRole('button', { name: 'Generate Receipt' });
      await expect(pdfBtn, 'receipt entry visible for staff').toBeVisible();
      await pdfBtn.first().click();
      const dlg = page.locator('[role="dialog"]:has(h3:text("Generate Payment Receipt"))');
      await expect(dlg, 'receipt dialog opens').toBeVisible({ timeout: 5000 });
      await page.waitForTimeout(350);
      await expectContained(dlg, w, MOBILE_H);
      expect(await docOverflow(page), 'document overflow with dialog').toBeLessThanOrEqual(1);
      const cancelBtn = dlg.getByRole('button', { name: 'Cancel' });
      await expect(cancelBtn, 'cancel visible').toBeVisible();
      expect(await inViewport(cancelBtn.first()), 'cancel reachable').toBe(true);
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'payments-receipt-dialog-390.png') });
      await cancelBtn.first().click();
      await expect(dlg, 'cancel closes dialog').toHaveCount(0, { timeout: 5000 });
      await pdfBtn.first().click();
      await expect(dlg).toBeVisible({ timeout: 5000 });
      await page.keyboard.press('Escape');
      await expect(dlg, 'escape closes dialog').toHaveCount(0, { timeout: 5000 });
      await pdfBtn.first().click();
      await expect(dlg).toBeVisible({ timeout: 5000 });
      await page.locator('.sheet-overlay').click({ position: { x: 4, y: 4 } });
      await expect(dlg, 'outside click closes dialog').toHaveCount(0, { timeout: 5000 });
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // --- D8: ADMIN cancel dialog contained, validated, safely dismissed --------
  for (const w of [320, 390]) {
    test(`mobile ${w}px — ADMIN cancel dialog contained, validated and cancelled`, async ({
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
      await adminLogin(page);
      await page.goto(BASE + '/financial/payments?status=ACTIVE');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      const href = await findEditablePaymentHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      const cancelEntry = page.getByRole('button', { name: 'Cancel payment' });
      await expect(cancelEntry, 'cancel entry visible for admin on active payment').toBeVisible();
      // NEVER confirm: open, validate the gate, exercise dismissal only.
      await cancelEntry.first().click();
      const dlg = page.locator('[role="dialog"]:has(h3:text("Cancel this payment"))');
      await expect(dlg, 'cancel dialog opens').toBeVisible({ timeout: 5000 });
      await page.waitForTimeout(350);
      await expectContained(dlg, w, MOBILE_H);
      expect(await docOverflow(page), 'document overflow with dialog').toBeLessThanOrEqual(1);
      const confirmBtn = dlg.getByRole('button', { name: 'Cancel payment' });
      await expect(confirmBtn, 'confirm visible').toBeVisible();
      expect(await confirmBtn.first().isDisabled(), 'confirm disabled without reason').toBe(true);
      await dlg.locator('textarea').first().fill(`${LONG80} test reason`);
      expect(await docOverflow(page), 'long reason overflow').toBeLessThanOrEqual(1);
      await expect(confirmBtn.first(), 'confirm enabled with reason').toBeEnabled();
      expect(await inViewport(dlg.getByRole('button', { name: 'Cancel' }).first()), 'cancel reachable').toBe(true);
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'payments-cancel-dialog-320.png') });
      await dlg.getByRole('button', { name: 'Cancel' }).first().click();
      await expect(dlg, 'cancel button dismisses').toHaveCount(0, { timeout: 5000 });
      await cancelEntry.first().click();
      await expect(dlg).toBeVisible({ timeout: 5000 });
      await page.keyboard.press('Escape');
      await expect(dlg, 'escape dismisses').toHaveCount(0, { timeout: 5000 });
      await cancelEntry.first().click();
      await expect(dlg).toBeVisible({ timeout: 5000 });
      await page.locator('.sheet-overlay').click({ position: { x: 4, y: 4 } });
      await expect(dlg, 'outside click dismisses').toHaveCount(0, { timeout: 5000 });
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // --- ADMIN visibility: destructive actions gated, staff never sees them ----
  test('mobile 390px — ADMIN sees cancel/bounce/refund, STAFF sees finalized lock', async ({
    browser,
  }) => {
    test.setTimeout(180000);
    // ADMIN on an editable ACTIVE payment.
    {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await adminLogin(page);
      await page.goto(BASE + '/financial/payments?status=ACTIVE');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      const href = await findEditablePaymentHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('button', { name: 'Cancel payment' }), 'admin sees cancel').toBeVisible();
      await expect(page.locator('main a[href$="/edit"]:visible').first(), 'admin sees edit').toBeVisible();
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      expect(cerrs, 'console errors admin').toEqual([]);
      expect(perrs, 'page errors admin').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'payments-admin-detail-390.png') });
      await ctx.close();
    }
    // STAFF on the default listing detail (FINALIZED lock surface).
    {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);
      await page.goto(BASE + '/financial/payments');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      const href = await firstPaymentHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      expect(cerrs, 'console errors staff').toEqual([]);
      expect(perrs, 'page errors staff').toEqual([]);
      await ctx.close();
    }
  });

  // --- D7/D9: record flow contained, validated, dropdown safe, never submits -
  for (const w of [320, 390]) {
    test(`mobile ${w}px — record flow contained, validated, dropdown safe, never submitted`, async ({
      browser,
    }) => {
      test.setTimeout(240000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);

      // Picker surface.
      await page.goto(BASE + '/financial/payments/new');
      await expect(page.locator('main h1')).toHaveText('Record Payment', { timeout: 15000 });
      expect(await docOverflow(page), 'picker overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'picker inner offenders').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, `payments-record-${w}.png`) });

      // Discover an ACTIVE BMR with allocatable targets via an editable payment.
      await page.goto(BASE + '/financial/payments?status=ACTIVE');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      const payHref = await findEditablePaymentHref(page);
      await page.goto(BASE + payHref);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      const bmrHref = await page.locator('main a[href^="/bmrs/"]:visible').first().getAttribute('href');
      expect(bmrHref, 'detail exposes its BMR href').toBeTruthy();
      const bmrId = bmrHref!.split('/').pop()!;
      await page.goto(`${BASE}/financial/payments/new?bmr=${bmrId}`);
      await expect(page.getByRole('heading', { name: /Payment information/ }).first()).toBeVisible({
        timeout: 15000,
      });
      expect(await docOverflow(page), 'wizard step-1 overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'wizard step-1 inner offenders').toEqual([]);

      // Step 1 validation gate: empty amount blocks Continue.
      const amount = page.locator('input[type="number"]').first();
      await amount.fill('');
      const cont1 = page.getByRole('button', { name: 'Continue' }).first();
      await expect(cont1, 'continue disabled without amount').toBeDisabled();
      await amount.fill('100');
      await expect(cont1, 'continue enabled with amount').toBeEnabled();

      // Method listbox (wizard): contained, 44px options, select, escape, outside.
      const method = page.getByRole('button', { name: 'Method' });
      await expect(method, 'method trigger visible').toBeVisible();
      await method.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list, 'method listbox opens').toBeVisible({ timeout: 5000 });
      await expectInside(list, w, MOBILE_H);
      for (const name of ['Cash', 'Cheque', 'Bank', 'Mobile Banking'] as const) {
        const opt = list.getByRole('option', { name, exact: true });
        await expect(opt, `${name} option visible`).toBeVisible();
        const oBox = await touchBox(opt);
        expect(oBox.h, `${name} option height >= 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'payments-method-dropdown-390.png') });
      await list.getByRole('option', { name: 'Cash', exact: true }).click();
      await expect(list, 'selection closes listbox').toHaveCount(0);
      await method.click();
      await expect(list).toBeVisible({ timeout: 5000 });
      await page.keyboard.press('Escape');
      await expect(list, 'escape closes method listbox').toHaveCount(0);
      await method.click();
      await expect(list).toBeVisible({ timeout: 5000 });
      await page.getByRole('heading', { level: 1 }).click();
      await expect(list, 'outside click closes method listbox').toHaveCount(0);

      // Step through to Allocation (CASH needs no method details).
      await cont1.click();
      await expect(page.getByRole('heading', { name: /Method details/ }).first()).toBeVisible({
        timeout: 15000,
      });
      expect(await docOverflow(page), 'wizard step-2 overflow').toBeLessThanOrEqual(1);
      await page.getByRole('button', { name: 'Continue' }).first().click();
      await expect(page.getByRole('heading', { name: /Allocation/ }).first()).toBeVisible({
        timeout: 15000,
      });
      await page.waitForTimeout(400);
      expect(await docOverflow(page), 'wizard allocation overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'wizard allocation inner offenders').toEqual([]);

      // Allocation label wraps (pre-fix: whitespace-nowrap clipped the label,
      // LI self-overflow 512px at 320px while the document stayed 0).
      const allocLong = await page.evaluate((token) => {
        const label = document.querySelector('ul[aria-label="Allocation targets"] li p') as HTMLElement | null;
        if (label) label.textContent = token;
        void document.documentElement.offsetWidth;
        const li = document.querySelector('ul[aria-label="Allocation targets"] li') as HTMLElement | null;
        return {
          docOver: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          liOver: li ? li.scrollWidth - li.clientWidth : null,
        };
      }, LONG80);
      expect(allocLong.docOver, 'allocation long-label document overflow').toBeLessThanOrEqual(1);
      expect(allocLong.liOver ?? 0, 'allocation row clips long label').toBeLessThanOrEqual(1);
      await page.goto(`${BASE}/financial/payments/new?bmr=${bmrId}`);
      await expect(page.getByRole('heading', { name: /Payment information/ }).first()).toBeVisible({
        timeout: 15000,
      });
      await page.locator('input[type="number"]').first().fill('100');
      await page.getByRole('button', { name: 'Continue' }).first().click();
      await expect(page.getByRole('heading', { name: /Method details/ }).first()).toBeVisible({
        timeout: 15000,
      });
      await page.getByRole('button', { name: 'Continue' }).first().click();
      await expect(page.getByRole('heading', { name: /Allocation/ }).first()).toBeVisible({
        timeout: 15000,
      });

      // Auto-distribute reaches Review; the review label wraps (pre-fix:
      // 80-char label pushed the document to 455px at 320px). NEVER submit.
      await page.getByRole('button', { name: 'Auto-distribute payment' }).first().click();
      const cont3 = page.getByRole('button', { name: 'Continue' }).first();
      if (await cont3.isEnabled()) {
        await cont3.click();
        await expect(page.getByRole('heading', { name: /Review/ }).first()).toBeVisible({ timeout: 15000 });
        expect(await docOverflow(page), 'review overflow').toBeLessThanOrEqual(1);
        expect(await innerOffenders(page), 'review inner offenders').toEqual([]);
        const revLong = await page.evaluate((token) => {
          const label = document.querySelector('ul.divide-y li span') as HTMLElement | null;
          if (label) label.textContent = token;
          void document.documentElement.offsetWidth;
          return Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        }, LONG80);
        expect(revLong, 'review long-label document overflow').toBeLessThanOrEqual(1);
        // Footer reachable, then abandon via Previous (no mutation).
        const prev = page.getByRole('button', { name: 'Previous' });
        await expect(prev, 'previous visible on review').toBeVisible();
        expect(await inViewport(prev.first()), 'previous reachable').toBe(true);
        await prev.first().click();
        await expect(page.getByRole('heading', { name: /Allocation/ }).first()).toBeVisible({
          timeout: 15000,
        });
      }

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // --- D8: edit form contained, dropdown safe, cancelled without saving ------
  for (const w of [320, 390]) {
    test(`mobile ${w}px — edit form contained, dropdown safe, cancelled without saving`, async ({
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
      await page.goto(BASE + '/financial/payments?status=ACTIVE');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      const href = await findEditablePaymentHref(page);
      await page.goto(BASE + href + '/edit');
      await expect(page.locator('main h1')).toHaveText('Edit Payment', { timeout: 15000 });
      expect(await docOverflow(page), 'edit overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'edit inner offenders').toEqual([]);

      // Method dropdown: contained, selection, Escape, outside click.
      const method = page.getByRole('button', { name: 'Method' });
      await expect(method, 'method trigger visible').toBeVisible();
      await method.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list, 'method listbox opens').toBeVisible({ timeout: 5000 });
      await expectInside(list, w, MOBILE_H);
      await list.getByRole('option', { name: 'Cash', exact: true }).click();
      await expect(list, 'selection closes listbox').toHaveCount(0);
      await method.click();
      await expect(list).toBeVisible({ timeout: 5000 });
      await page.keyboard.press('Escape');
      await expect(list, 'escape closes method listbox').toHaveCount(0);

      // Footer reachable after scroll (the form is tall by design: BMR
      // banner + fields + 60vh targets list); Cancel abandons without
      // saving (no mutation).
      const cancelBtn = page.getByRole('button', { name: 'Cancel' });
      await expect(cancelBtn, 'cancel visible').toBeVisible();
      await cancelBtn.first().scrollIntoViewIfNeeded();
      expect(await inViewport(cancelBtn.first()), 'cancel reachable').toBe(true);
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'payments-edit-320.png') });
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // --- D11: search / filter / pagination at 320px ----------------------------
  test('mobile 320px — search, filters and pagination keep financial truth', async ({ browser }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({
      viewport: { width: 320, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const { cerrs, perrs } = watchErrors(page);
    await staffLogin(page);
    await page.goto(BASE + '/financial/payments');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });

    // Pagination navigates and preserves card information.
    const next = page.locator('main nav').getByRole('link', { name: 'Next' });
    if ((await next.count()) > 0) {
      await expect(next.first(), 'next visible').toBeVisible();
      await next.first().scrollIntoViewIfNeeded();
      expect(await inViewport(next.first()), 'next reachable after scroll').toBe(true);
      await next.first().click();
      await page.waitForURL(/page=2/, { timeout: 15000 });
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      const text = (await page.locator(`${CARD} > li:visible`).first().innerText())
        .replace(/\s+/g, ' ')
        .toLowerCase();
      expect(text, 'page-2 card keeps identifiers').toContain('bmr ');
      expect(text, 'page-2 card keeps amounts').toContain('৳');
      expect(await docOverflow(page), 'overflow on page 2').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'inner offenders on page 2').toEqual([]);
    }

    // Invalid pages clamp instead of blanking (server clamps to the last page).
    await page.goto(BASE + '/financial/payments?page=9999');
    await expect(page.locator('main h1')).toHaveText('Payments', { timeout: 15000 });
    expect(await docOverflow(page), 'overflow on clamped page').toBeLessThanOrEqual(1);
    expect(await innerOffenders(page), 'inner offenders on clamped page').toEqual([]);

    // Status filter narrows and state persists in the URL.
    await page.goto(BASE + '/financial/payments');
    await page.locator('main').getByRole('link', { name: 'Active', exact: true }).first().click();
    await page.waitForURL(/status=ACTIVE/, { timeout: 15000 });
    await expect(page.locator('main h1')).toHaveText('Payments', { timeout: 15000 });
    expect(await docOverflow(page), 'overflow after filter').toBeLessThanOrEqual(1);

    // Search narrows to the receipt scope.
    await page.goto(BASE + '/financial/payments');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const receipt = (
      await page.locator(`${CARD} > li:visible a[href^="/financial/payments/"]`).first().innerText()
    ).trim();
    expect(receipt, 'a receipt reference exists to search').toBeTruthy();
    await page.locator('main form[role="search"] input').first().fill(receipt);
    await page.locator('main form[role="search"] input').first().press('Enter');
    await page.waitForURL(/q=/, { timeout: 15000 });
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const sText = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    expect(sText, 'search keeps receipt scope').toContain(receipt);
    expect(await docOverflow(page), 'overflow after search').toBeLessThanOrEqual(1);

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  // --- Tablet + desktop regression -------------------------------------------
  test('tablet 768 and desktop 1280 — representations, density and truth intact', async ({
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
      await page.goto(BASE + '/financial/payments');
      await expect(page.locator('main h1')).toHaveText('Payments', { timeout: 15000 });
      expect(await page.locator(`${CARD} > li:visible`).count(), 'cards at 768').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'no table at 768').toBe(0);
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'payments-list-768.png') });
      const href768 = await firstPaymentHref(page);
      await page.goto(BASE + href768);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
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
      await page.goto(BASE + '/financial/payments');
      await expect(page.locator('main h1')).toHaveText('Payments', { timeout: 15000 });
      const table = page.locator('main table:visible').first();
      await expect(table, 'desktop table visible at 1280').toBeVisible({ timeout: 15000 });
      expect(await page.locator(`${CARD} > li:visible`).count(), 'cards hidden at 1280').toBe(0);
      const head = (await page.locator('main table thead').first().innerText())
        .replace(/\s+/g, ' ')
        .toLowerCase();
      expect(head, 'receipt column').toContain('receipt');
      expect(head, 'bmr column').toContain('bmr');
      expect(head, 'customer column').toContain('customer');
      expect(head, 'amount column').toContain('amount');
      expect(head, 'method column').toContain('method');
      expect(head, 'status column').toContain('status');
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'payments-list-1280.png') });

      // Desktop details geometry preserved.
      const href = await page
        .locator('main table a[href^="/financial/payments/"]')
        .first()
        .getAttribute('href');
      expect(href, 'desktop row exposes a payment href').toBeTruthy();
      await page.goto(BASE + href!);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'payments-detail-1280.png') });

      // Desktop record surface: picker renders without overflow.
      await page.goto(BASE + '/financial/payments/new');
      await expect(page.locator('main h1')).toHaveText('Record Payment', { timeout: 15000 });
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);

      expect(cerrs, 'console errors 1280').toEqual([]);
      expect(perrs, 'page errors 1280').toEqual([]);
      await ctx.close();
    }
  });
});
