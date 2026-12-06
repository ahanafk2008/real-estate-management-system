import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Installments mobile audit suite (presentation layer only).
 *
 * Rendering model: desktop table (lg+ only) + mobile card list (lg:hidden).
 * Every meaningful desktop column (No., BMR, Customer, Amount, Paid,
 * Outstanding, Status, Payment state) is mirrored on the mobile card.
 *
 * Financial safety: this suite NEVER submits a payment mutation. The Record
 * Payment wizard is opened, inspected and closed via Cancel/Close/Escape.
 * Displayed financial truth is pinned by asserting identical values across
 * the mobile card, the desktop row and the details dialog.
 */

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'installments-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required mobile width matrix (320/390/440 prioritized by the audit).
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile touch bar: installments-owned actionable controls (card
// installment button, card BMR link, card Details button, Record Payment,
// filter chips) are held to 44px. Shared primitives (SearchBar h-9,
// Pagination, Button h-8/h-9 sizes) stay untouched — measured for visibility
// and containment only, consistent with the sibling financial suites.
const TOUCH = 44;
// Long unbroken token for the D3 probes (empty state, card, dialog).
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

// ADMIN login with MFA — installments require staff; ADMIN must see the same truth.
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
 * real horizontal scroll container clips it.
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

function detailsDialog(page: Page) {
  return page.locator('[role="dialog"]:has(h3:text("Installment Details"))');
}

test.describe('installments mobile', () => {
  // --- D1/D2/D3/D4/D5: card representation, geometry, data, touch targets --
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
      await page.goto(BASE + '/financial/installments');
      await expect(page.locator('main h1')).toHaveText('Installments', { timeout: 15000 });

      // Correct mobile representation: cards visible, desktop table hidden.
      const cards = page.locator(`${CARD} > li:visible`);
      expect(await cards.count(), 'mobile cards must render').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'desktop table hidden on mobile').toBe(0);

      // Geometry: no document overflow, no inaccessible inner overflow.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'inner overflow offenders').toEqual([]);

      // Every meaningful desktop field is mirrored on the card.
      const card = cards.first();
      const text = (await card.innerText()).replace(/\s+/g, ' ').toLowerCase();
      expect(text, 'installment number').toMatch(/#\d+/);
      expect(text, 'BMR identifier').toContain('bmr ');
      expect(text, 'customer label').toContain('customer');
      expect(text, 'amount label').toContain('amount');
      expect(text, 'paid label').toContain('paid');
      expect(text, 'outstanding label').toContain('outstanding');
      expect(text, 'amounts render with taka symbol').toContain('৳');

      // Installments-owned touch targets clear the 44px bar (pre-fix live
      // probe: number button 16×20, BMR link 52×16, Details 91×36).
      const numBtn = card.getByRole('button', { name: /^View details for installment/ });
      await expect(numBtn, 'installment number button visible').toBeVisible();
      const nBox = await touchBox(numBtn);
      expect(nBox.h, 'number button height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(nBox.w, 'number button width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const bmrLink = card.locator('a[href^="/bmrs/"]').first();
      await expect(bmrLink, 'card BMR link visible').toBeVisible();
      const bBox = await touchBox(bmrLink);
      expect(bBox.h, 'BMR link height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(bBox.w, 'BMR link width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const detailsBtn = card.getByRole('button', { name: 'Details', exact: true });
      await expect(detailsBtn, 'Details button visible').toBeVisible();
      const dBox = await touchBox(detailsBtn);
      expect(dBox.h, 'Details height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(dBox.w, 'Details width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      // Filter chips: installments-owned, 44px on mobile (sm: resets to the
      // established 28px desktop density). Pre-fix probe: 28px tall.
      for (const name of ['Active', 'Cancelled', 'Paid', 'Unpaid'] as const) {
        const chip = page.locator('main').getByRole('link', { name, exact: true }).first();
        await expect(chip, `${name} chip visible`).toBeVisible();
        const cBox = await touchBox(chip);
        expect(cBox.h, `${name} chip height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(await inViewport(chip), `${name} chip in viewport`).toBe(true);
      }

      // Shared primitives: measured for visibility/containment only.
      const search = page.locator('main input[name="q"]').first();
      await expect(search, 'search visible').toBeVisible();
      expect(await inViewport(search), 'search in viewport').toBe(true);

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'installments-list-320.png') });
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'installments-list-390.png') });
      await ctx.close();
    });
  }

  // --- States: cancelled + paid listings ------------------------------------
  for (const [label, qs, marker] of [
    ['cancelled', '?status=CANCELLED', 'cancelled'],
    ['paid', '?paymentState=PAID', 'paid'],
  ] as const) {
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
      await page.goto(BASE + '/financial/installments' + qs);
      await expect(page.locator('main h1')).toHaveText('Installments', { timeout: 15000 });
      const cards = page.locator(`${CARD} > li:visible`);
      expect(await cards.count(), `${label} cards render`).toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count()).toBe(0);
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      const card = cards.first();
      const text = (await card.innerText()).replace(/\s+/g, ' ').toLowerCase();
      expect(text, 'BMR identifier').toContain('bmr ');
      expect(text, 'customer label').toContain('customer');
      expect(text, `${label} marker`).toContain(marker);
      expect(text, 'amounts render').toContain('৳');
      const detailsBtn = card.getByRole('button', { name: 'Details', exact: true });
      const dBox = await touchBox(detailsBtn);
      expect(dBox.h, 'Details height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, `installments-${label}-390.png`) });
      await ctx.close();
    });
  }

  // --- D3: long unbroken search token stays inside the empty state ----------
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
      await page.goto(`${BASE}/financial/installments?q=${LONG80}`);
      await expect(
        page.getByText('No matching installments', { exact: true }),
        'empty state renders'
      ).toBeVisible({ timeout: 15000 });
      const desc = page.locator('main p').filter({ hasText: LONG80 });
      await expect(desc, 'description with long token visible').toBeVisible();
      const g = await desc.boundingBox();
      expect(g, 'description box renders').not.toBeNull();
      expect(g!.x, 'description left edge').toBeGreaterThanOrEqual(-1);
      expect(g!.x + g!.width, 'description right edge in viewport').toBeLessThanOrEqual(w + 1);
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'inner overflow offenders').toEqual([]);
      // Clear search recovers the listing with financial truth intact.
      await page.getByRole('link', { name: 'Clear search' }).click();
      await page.waitForURL((url) => !url.searchParams.has('q'), { timeout: 15000 });
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 30000 });
      expect(await docOverflow(page), 'overflow after clear').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'installments-long-query-320.png') });
      }
      await ctx.close();
    });
  }

  // --- D3: 80-char token inside the card wraps without overflow -------------
  test('mobile 320px — long customer token inside the card stays contained', async ({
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
    await page.goto(BASE + '/financial/installments');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const res = await page.evaluate((token) => {
      const card = document.querySelectorAll('main ul[class*="lg:hidden"] > li')[0] as HTMLElement;
      const dds = card.querySelectorAll('dd');
      (dds[1] as HTMLElement).textContent = token;
      const r = card.getBoundingClientRect();
      const bad: string[] = [];
      for (const node of Array.from(card.querySelectorAll('*'))) {
        const e = node as HTMLElement;
        const b = e.getBoundingClientRect();
        if (b.width > 0 && b.height > 0 && Math.round(b.right) - document.documentElement.clientWidth > 1) {
          bad.push(e.tagName + ':' + ((e.className || '').toString().slice(0, 60)));
          break;
        }
      }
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
    await page.screenshot({ path: path.join(SHOTS, 'installments-long-card-320.png') });
    await ctx.close();
  });

  // --- Financial display invariants: card == dialog == desktop --------------
  test('financial truth identical across mobile card, dialog and desktop row', async ({
    browser,
  }) => {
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
    await m.goto(BASE + '/financial/installments');
    await expect(m.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const cardText = (await m.locator(`${CARD} > li:visible`).first().innerText()).replace(/\s+/g, ' ');
    const moneyRe = /৳[\d,]+(?:\.\d+)?/g;
    const cardMoney = cardText.match(moneyRe);
    expect(cardMoney, 'card renders three money values').not.toBeNull();
    expect(cardMoney, 'card renders amount/paid/outstanding').toHaveLength(3);

    // Same installment in the details dialog — exact same values.
    await m.locator(`${CARD} > li:visible`).first().getByRole('button', { name: 'Details', exact: true }).click();
    const dlg = detailsDialog(m);
    await expect(dlg, 'dialog opens').toBeVisible({ timeout: 8000 });
    await m.waitForTimeout(400);
    const dlgText = (await dlg.innerText()).replace(/\s+/g, ' ');
    const dlgMoney = dlgText.match(moneyRe);
    expect(dlgMoney, 'dialog renders money values').not.toBeNull();
    for (const v of cardMoney!) {
      expect(dlgMoney, `dialog shows card value ${v}`).toContain(v);
    }
    const cardNo = cardText.match(/#\d+/)?.[0];
    expect(cardNo, 'card shows installment number').toBeTruthy();
    expect(dlgText, 'dialog shows same installment number').toContain(cardNo!);
    const cardBmr = cardText.match(/BMR \d+/)?.[0];
    expect(cardBmr, 'card shows BMR number').toBeTruthy();
    expect(dlgText, 'dialog shows same BMR number').toContain(cardBmr!);
    await m.keyboard.press('Escape');
    await expect(dlg, 'escape closes dialog').toHaveCount(0, { timeout: 5000 });
    expect(cerrsM, 'console errors mobile').toEqual([]);
    expect(perrsM, 'page errors mobile').toEqual([]);
    await ctxM.close();

    // Desktop row values — exact same financial truth.
    const ctxD = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const d = await ctxD.newPage();
    const { cerrs: cerrsD, perrs: perrsD } = watchErrors(d);
    await staffLogin(d);
    await d.goto(BASE + '/financial/installments');
    await expect(d.locator('main table:visible')).toBeVisible({ timeout: 15000 });
    const rowText = (await d.locator('main table tbody tr').first().innerText()).replace(/\s+/g, ' ');
    const rowMoney = rowText.match(moneyRe);
    expect(rowMoney, 'desktop row renders money values').not.toBeNull();
    expect(rowMoney, 'desktop amounts identical to mobile card').toEqual(cardMoney);
    expect(rowText, 'desktop shows same installment number').toContain(cardNo!);
    expect(rowText, 'desktop shows same BMR number').toContain(cardBmr!);
    expect(cerrsD, 'console errors desktop').toEqual([]);
    expect(perrsD, 'page errors desktop').toEqual([]);
    await ctxD.close();
  });

  // --- D6/D7: details dialog contained, readable, dismissible ---------------
  for (const w of [320, 390]) {
    test(`mobile ${w}px — installment details dialog contained and dismissible`, async ({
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
      await page.goto(BASE + '/financial/installments');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      await page.locator(`${CARD} > li:visible`).first().getByRole('button', { name: 'Details', exact: true }).click();
      const dlg = detailsDialog(page);
      await expect(dlg, 'dialog opens').toBeVisible({ timeout: 8000 });
      await page.waitForTimeout(400);
      await expectContained(dlg, w, MOBILE_H);
      expect(await docOverflow(page), 'document overflow with dialog').toBeLessThanOrEqual(1);

      // Header visible, financial values readable and exact.
      const dlgText = (await dlg.innerText()).replace(/\s+/g, ' ');
      expect(dlgText, 'dialog title').toContain('Installment Details');
      expect(dlgText, 'dialog amounts readable').toContain('৳');
      const close = dlg.getByRole('button', { name: 'Close' });
      await expect(close, 'close visible').toBeVisible();
      expect(await inViewport(close), 'close reachable').toBe(true);

      // Record Payment entry (installments-owned instance) fits and is 44px.
      // The dialog body scrolls internally, so scroll the entry into view
      // first — a tall scrollable dialog is acceptable per the audit.
      const rec = dlg.getByRole('button', { name: 'Record Payment' });
      if ((await rec.count()) > 0) {
        await expect(rec, 'record payment visible').toBeVisible();
        await rec.scrollIntoViewIfNeeded();
        expect(await inViewport(rec), 'record payment reachable after scroll').toBe(true);
        const rBox = await touchBox(rec);
        expect(rBox.h, 'Record Payment height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      }
      await page.screenshot({ path: path.join(SHOTS, `installments-dialog-${w}.png`) });

      // Cancel path: Close button.
      await close.click();
      await expect(dlg, 'close button dismisses').toHaveCount(0, { timeout: 5000 });

      // Escape path.
      await page.locator(`${CARD} > li:visible`).first().getByRole('button', { name: 'Details', exact: true }).click();
      await expect(dlg).toBeVisible({ timeout: 8000 });
      await page.keyboard.press('Escape');
      await expect(dlg, 'escape dismisses').toHaveCount(0, { timeout: 5000 });

      // Outside-click path (overlay padding leaves a clickable rim).
      await page.locator(`${CARD} > li:visible`).first().getByRole('button', { name: 'Details', exact: true }).click();
      await expect(dlg).toBeVisible({ timeout: 8000 });
      await page.locator('.sheet-overlay').click({ position: { x: 4, y: 4 } });
      await expect(dlg, 'outside click dismisses').toHaveCount(0, { timeout: 5000 });

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // --- D3: 80-char token inside the dialog wraps without clipping -----------
  test('mobile 320px — long customer token inside the dialog stays readable', async ({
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
    await page.goto(BASE + '/financial/installments');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    await page.locator(`${CARD} > li:visible`).first().getByRole('button', { name: 'Details', exact: true }).click();
    const dlg = detailsDialog(page);
    await expect(dlg, 'dialog opens').toBeVisible({ timeout: 8000 });
    await page.waitForTimeout(400);
    // Synthetic hostile value in the free-text Customer slot (pre-fix live
    // probe: 49px label/value overlap, value clipped by the panel).
    const res = await dlg.evaluate((d, token) => {
      const el = d as HTMLElement;
      const cust = Array.from(el.querySelectorAll('a')).find((a) => a.href.includes('/customers/'));
      if (cust) (cust as HTMLElement).textContent = token;
      const panel = el.querySelector('.sheet-panel') as unknown as HTMLElement | null;
      const bad: string[] = [];
      for (const node of Array.from(el.querySelectorAll('*'))) {
        const e = node as HTMLElement;
        const r = e.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && Math.round(r.right) - document.documentElement.clientWidth > 1) {
          bad.push(e.tagName + ':' + ((e.className || '').toString().slice(0, 60)));
          break;
        }
      }
      return {
        hadCust: !!cust,
        panelOverX: panel ? panel.scrollWidth - panel.clientWidth : -1,
        docOver: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        bad,
      };
    }, LONG80);
    expect(res.hadCust, 'dialog exposes a customer link to stress').toBe(true);
    expect(res.docOver, 'document overflow with long token').toBeLessThanOrEqual(1);
    expect(res.panelOverX, 'panel horizontal overflow').toBeLessThanOrEqual(1);
    expect(res.bad, 'dialog elements past the viewport').toEqual([]);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await page.screenshot({ path: path.join(SHOTS, 'installments-dialog-long-320.png') });
    await page.keyboard.press('Escape');
    await expect(dlg, 'escape closes stressed dialog').toHaveCount(0, { timeout: 5000 });
    await ctx.close();
  });

  // --- D7: Record Payment wizard inspected, never submitted -----------------
  for (const w of [320, 390]) {
    test(`mobile ${w}px — record-payment sheet contained, fields fit, safely closed`, async ({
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
      await page.goto(BASE + '/financial/installments');
      await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
      await page.locator(`${CARD} > li:visible`).first().getByRole('button', { name: 'Details', exact: true }).click();
      const dlg = detailsDialog(page);
      await expect(dlg, 'dialog opens').toBeVisible({ timeout: 8000 });
      await page.waitForTimeout(400);
      const rec = dlg.getByRole('button', { name: 'Record Payment' });
      // The first default-sorted card is an UNPAID installment, so the entry exists.
      await expect(rec, 'record payment entry present').toHaveCount(1);
      await rec.click();
      const wiz = page.locator('[role="dialog"]:has(h3:text("Record Payment"))');
      await expect(wiz, 'payment sheet opens').toBeVisible({ timeout: 15000 });
      await page.waitForTimeout(1200);
      await expectContained(wiz, w, MOBILE_H);
      expect(await docOverflow(page), 'document overflow with sheet').toBeLessThanOrEqual(1);

      // Presentation only: amount/date fields fit, summary stays readable.
      const wizText = (await wiz.innerText()).replace(/\s+/g, ' ');
      expect(wizText, 'ledger summary readable').toContain('৳');
      const amount = wiz.locator('input[type="number"]').first();
      await expect(amount, 'amount field visible').toBeVisible();
      expect(await inViewport(amount), 'amount field reachable').toBe(true);
      const amtBox = await amount.boundingBox();
      expect(amtBox!.x, 'amount left edge').toBeGreaterThanOrEqual(-1);
      expect(amtBox!.x + amtBox!.width, 'amount right edge in viewport').toBeLessThanOrEqual(w + 1);
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'installments-payment-sheet-390.png') });
      }

      // NEVER submit: close via the sheet Close button.
      await wiz.getByRole('button', { name: 'Close' }).click();
      await expect(wiz, 'close dismisses sheet without mutation').toHaveCount(0, { timeout: 5000 });

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // --- D9/D8: no installments-owned menus or selects on the listing ---------
  test('mobile 390px — no installments-owned action menus or selects to trap', async ({
    browser,
  }) => {
    test.setTimeout(90000);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const { cerrs, perrs } = watchErrors(page);
    await staffLogin(page);
    await page.goto(BASE + '/financial/installments');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    // Filters are plain links (no listbox), cards expose direct buttons (no menu).
    expect(await page.locator('main [role="listbox"]').count(), 'no listing listbox').toBe(0);
    expect(
      await page.locator('main [role="menu"], main [data-state="open"]').count(),
      'no open menus'
    ).toBe(0);
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  // --- D10: search/filter/pagination behavior --------------------------------
  test('mobile 320px — search, filters and pagination keep financial truth', async ({
    browser,
  }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({
      viewport: { width: 320, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const { cerrs, perrs } = watchErrors(page);
    await staffLogin(page);
    await page.goto(BASE + '/financial/installments');
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });

    // Pagination navigates and preserves card information. The pager sits
    // below 30 cards, so scroll it into view before asserting reachability.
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
      expect(text, 'page-2 card keeps all fields').toContain('bmr ');
      expect(text, 'page-2 card keeps amounts').toContain('৳');
      expect(await docOverflow(page), 'overflow on page 2').toBeLessThanOrEqual(1);
      expect(await innerOffenders(page), 'inner offenders on page 2').toEqual([]);
    }

    // Status filter narrows and state persists in the URL.
    await page.goto(BASE + '/financial/installments');
    await page.locator('main').getByRole('link', { name: 'Cancelled', exact: true }).first().click();
    await page.waitForURL(/status=CANCELLED/, { timeout: 15000 });
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const cText = (await page.locator(`${CARD} > li:visible`).first().innerText())
      .replace(/\s+/g, ' ')
      .toLowerCase();
    expect(cText, 'cancelled filter marker').toContain('cancelled');
    expect(cText, 'filtered card keeps amounts').toContain('৳');

    // Search narrows to the BMR scope.
    const q = (cText.match(/bmr (\d+)/) || [])[1] ?? '';
    expect(q, 'a BMR number exists to search').toBeTruthy();
    await page.locator('main input[name="q"]').first().fill(q);
    await page.locator('main input[name="q"]').first().press('Enter');
    await page.waitForURL(/q=/, { timeout: 15000 });
    await expect(page.locator(`${CARD} > li:visible`).first()).toBeVisible({ timeout: 15000 });
    const sText = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    expect(sText, 'search keeps BMR scope').toContain(`BMR ${q}`);
    expect(await docOverflow(page), 'overflow after search').toBeLessThanOrEqual(1);

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  // --- ADMIN visibility ------------------------------------------------------
  test('mobile 390px — ADMIN sees the same listing truth as STAFF', async ({ browser }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const { cerrs, perrs } = watchErrors(page);
    await adminLogin(page);
    await page.goto(BASE + '/financial/installments');
    await expect(page.locator('main h1')).toHaveText('Installments', { timeout: 15000 });
    const cards = page.locator(`${CARD} > li:visible`);
    expect(await cards.count(), 'admin cards render').toBeGreaterThanOrEqual(1);
    expect(await page.locator('main table:visible').count()).toBe(0);
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    expect(await innerOffenders(page)).toEqual([]);
    const text = (await cards.first().innerText()).replace(/\s+/g, ' ').toLowerCase();
    expect(text, 'admin card keeps identifiers').toContain('bmr ');
    expect(text, 'admin card keeps amounts').toContain('৳');
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await page.screenshot({ path: path.join(SHOTS, 'installments-admin-390.png') });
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
      await page.goto(BASE + '/financial/installments');
      await expect(page.locator('main h1')).toHaveText('Installments', { timeout: 15000 });
      expect(await page.locator(`${CARD} > li:visible`).count(), 'cards at 768').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'no table at 768').toBe(0);
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'installments-list-768.png') });
      expect(cerrs, 'console errors 768').toEqual([]);
      expect(perrs, 'page errors 768').toEqual([]);
      await ctx.close();
    }

    // 1280: desktop table retained, cards hidden, density preserved.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const { cerrs, perrs } = watchErrors(page);
      await staffLogin(page);
      await page.goto(BASE + '/financial/installments');
      await expect(page.locator('main h1')).toHaveText('Installments', { timeout: 15000 });
      const table = page.locator('main table:visible').first();
      await expect(table, 'desktop table visible at 1280').toBeVisible({ timeout: 15000 });
      expect(await page.locator(`${CARD} > li:visible`).count(), 'cards hidden at 1280').toBe(0);
      const head = (await page.locator('main table thead').first().innerText())
        .replace(/\s+/g, ' ')
        .toLowerCase();
      for (const col of ['no.', 'bmr', 'customer', 'amount', 'paid', 'outstanding', 'status', 'payment state']) {
        expect(head, `${col} column present`).toContain(col);
      }
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      expect(await innerOffenders(page)).toEqual([]);

      // Desktop filter density preserved (established 28px chip height).
      const chip = page.locator('main').getByRole('link', { name: 'Active', exact: true }).first();
      const cBox = await touchBox(chip);
      expect(cBox.h, 'desktop chip density preserved').toBeLessThanOrEqual(32);

      // Desktop details dialog stays correct.
      await page.locator('main table tbody tr button').first().click();
      const dlg = detailsDialog(page);
      await expect(dlg, 'desktop dialog opens').toBeVisible({ timeout: 8000 });
      await page.waitForTimeout(400);
      await expectContained(dlg, 1280, 800);
      const dlgText = (await dlg.innerText()).replace(/\s+/g, ' ');
      expect(dlgText, 'desktop dialog amounts').toContain('৳');
      await page.keyboard.press('Escape');
      await expect(dlg, 'desktop escape closes').toHaveCount(0, { timeout: 5000 });
      await page.screenshot({ path: path.join(SHOTS, 'installments-list-1280.png') });

      expect(cerrs, 'console errors 1280').toEqual([]);
      expect(perrs, 'page errors 1280').toEqual([]);
      await ctx.close();
    }
  });
});
