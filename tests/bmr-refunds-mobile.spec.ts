import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const FIXTURES = path.join(ROOT, 'tests', 'mobile-refunds-audit');
const SHOTS = path.join(FIXTURES, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required mobile width matrix.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
// Meridian mobile touch bar: the Dev / Registration Charges remediations
// established min-h/min-w of 44px for card titles and card row actions
// (DevChargeEditButton, registration RowAction). The refund card's title is
// its tap target, so it is held to the same bar.
const TOUCH = 44;
const MOBILE_H = 844;

/** ACTIVE BMR holding 3 refund records (2 ACTIVE, 1 CANCELLED) — the refunds
 *  list target (resolved from the live DB, see tests/mobile-refunds-audit). */
const BMR = JSON.parse(fs.readFileSync(path.join(FIXTURES, '_bmr.json'), 'utf8')).bmrId as string;
/** ACTIVE BMR with six refundable payments — the "New Refund" payment-selection
 *  dialog and the refund wizard target. */
const ENTRY_BMR = JSON.parse(fs.readFileSync(path.join(FIXTURES, '_entry-bmr.json'), 'utf8')).bmrId as string;
/** BMR carrying one dev charge and one registration charge — the negative
 *  control for the shared components/bmr/tabs.tsx module. */
const CONTROL_BMR = JSON.parse(fs.readFileSync(path.join(FIXTURES, '_control-bmr.json'), 'utf8'))
  .bmrId as string;

// The mobile card list; the desktop table lives in the hidden lg:block wrapper.
const CARD = 'main ul.lg\\:hidden';
// Card title → refund record link (the refunds card's tap target).
const REFUND_LINK = 'a[aria-label^="View details for refund"]';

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

// ADMIN login with MFA — the refund entry point (Refunds tab "New Refund")
// and the refund wizard itself are ADMIN-only.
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

async function gotoTab(page: Page, bmr: string, tab = 'refunds') {
  await page.goto(`${BASE}/bmrs/${bmr}?tab=${tab}`);
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
}

function docOverflow(page: Page) {
  return page.evaluate(
    () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
  );
}

async function touchBox(el: Locator) {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
}

/** Dialog panel must sit fully inside the viewport. */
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
async function expectPopupInsideViewport(el: Locator, w: number, h: number) {
  const box = await el.boundingBox();
  expect(box, 'popup must render').not.toBeNull();
  expect(box!.x, 'popup left').toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width, 'popup right').toBeLessThanOrEqual(w + 1);
  expect(box!.y, 'popup top').toBeGreaterThanOrEqual(-1);
  expect(box!.y + box!.height, 'popup bottom').toBeLessThanOrEqual(h + 1);
}

async function inViewport(el: Locator) {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1;
  });
}


test.describe('bmr refunds mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — refund cards, hidden table, tap target, data parity, overflow`, async ({ browser }) => {
      test.setTimeout(120000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await staffLogin(page);
      await gotoTab(page, BMR);

      // The server-rendered record count must equal the number of cards: no
      // refund record may hide behind horizontal scroll.
      const described = await page.locator('main p', { hasText: 'refund records' }).first().innerText();
      const expected = Number(/(\d+)\s+refund records/.exec(described)?.[1] ?? '-1');
      expect(expected, 'record count parsed from the Refunds card header').toBeGreaterThanOrEqual(1);
      const cards = page.locator(`${CARD} li:visible`);
      expect(await cards.count(), 'one card per refund record').toBe(expected);
      expect(await page.locator('main table:visible').count(), 'desktop refunds table must be hidden').toBe(0);
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);

      // Every desktop column survives on the card: the hidden desktop table is
      // the source of truth for Amount / Method / Reason / Status.
      const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
      const tableCells = await page.locator('main table tbody tr').evaluateAll((rows) =>
        rows.map((row) =>
          Array.from(row.querySelectorAll('td')).map((td) => (td.textContent ?? '').replace(/\s+/g, ' ').trim())
        )
      );
      const cardText = norm(await cards.first().innerText());
      expect(cardText, 'card shows the Amount column').toMatch(/৳/);
      expect(cardText, 'card shows the Method column').toMatch(/Cash|Cheque|Bank|Mobile Banking/i);
      expect(cardText, 'card shows the Status column').toMatch(/Active|Cancelled/i);
      const first = tableCells[0] ?? [];
      if (first[3]) expect(cardText, 'card shows the Reason column').toContain(norm(first[3]));
      if (first[1]) expect(cardText, 'card shows the refund amount').toContain(norm(first[1]));

      // The card title is the card's tap target and must clear the Meridian bar.
      const tap = cards.first().locator(`${REFUND_LINK}:visible`).first();
      await expect(tap, 'card title / refund link visible').toBeVisible();
      expect((await touchBox(tap)).h, 'card tap target height').toBeGreaterThanOrEqual(TOUCH);

      // Class B: the ADMIN-only refund entry point stays invisible to staff.
      expect(
        await page.locator('main button:visible').filter({ hasText: /New Refund/ }).count(),
        'staff must not see the ADMIN-only refund entry point'
      ).toBe(0);

      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, `refunds-cards-${w}.png`), fullPage: true });
      }

      // The card opens the same refund record the desktop date cell links to.
      const href = await tap.getAttribute('href');
      expect(href, 'card links to a refund record').toMatch(/^\/financial\/refunds\/[0-9a-f-]{36}$/);
      await tap.click({ timeout: 10000 });
      await page.waitForURL(new RegExp(`${href}$`), { timeout: 60000 });
      await expect(page.locator('main h1')).toContainText(/Refund of/i, { timeout: 15000 });
      expect(await docOverflow(page), 'detail page overflow').toBeLessThanOrEqual(1);

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  for (const w of [320, 390]) {
    test(`admin ${w}px — New Refund dialog contained, wizard form and confirm reachable`, async ({ browser }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoTab(page, ENTRY_BMR);
      await expect(page.getByText('No refunds').first(), 'empty state on the probe BMR').toBeVisible({
        timeout: 10000,
      });

      const newRefund = page.locator('main button:visible').filter({ hasText: /New Refund/ }).first();
      await expect(newRefund, 'ADMIN refund entry point visible').toBeVisible({ timeout: 10000 });
      await newRefund.click({ timeout: 10000 });

      // --- Payment-selection dialog ---
      const dlg = page.locator('[role="dialog"]:has(h3:text("Refund a payment"))');
      await expect(dlg).toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(350);
      await expectContained(dlg, w, MOBILE_H);
      const rows = dlg.locator('ul li a:visible');
      const rowCount = await rows.count();
      expect(rowCount, 'every refundable payment of the BMR is listed').toBeGreaterThanOrEqual(2);
      for (let i = 0; i < rowCount; i++) {
        const box = await rows.nth(i).boundingBox();
        expect(box!.x, `dialog row ${i} left`).toBeGreaterThanOrEqual(-1);
        expect(box!.x + box!.width, `dialog row ${i} right`).toBeLessThanOrEqual(w + 1);
      }
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'refunds-entry-dialog-390.png') });
      }

      // Escape closes the dialog and leaves the BMR page in place.
      await page.keyboard.press('Escape');
      await expect(dlg).toBeHidden({ timeout: 5000 });
      expect(new URL(page.url()).pathname, 'still on the BMR page').toBe(`/bmrs/${ENTRY_BMR}`);

      // --- Refund wizard ---
      await newRefund.click({ timeout: 10000 });
      await expect(dlg).toBeVisible({ timeout: 10000 });
      await dlg.locator('ul li a:visible').first().click({ timeout: 10000 });
      await page.waitForURL(/\/financial\/refunds\/new\?payment=/, { timeout: 60000 });
      await expect(page.getByRole('heading', { level: 1, name: 'Issue Refund' })).toBeVisible({ timeout: 15000 });
      expect(await docOverflow(page), 'wizard document overflow').toBeLessThanOrEqual(1);

      // Nothing on the wizard page may be wider than the viewport (the
      // dropdowns are portalled, so this also proves no sideways escape).
      const widest = await page
        .locator('main *')
        .evaluateAll((els, vw) => Math.max(0, ...els.map((el) => el.getBoundingClientRect().width - vw)), w);
      expect(widest, 'no element wider than the viewport').toBeLessThanOrEqual(1);

      // Allocation row selects.
      const alloc = page.locator('label:has(input[type="checkbox"])').first();
      await expect(alloc, 'allocation row visible').toBeVisible();
      await alloc.click({ timeout: 5000 });
      expect(await alloc.locator('input[type="checkbox"]').isChecked(), 'allocation selected').toBe(true);

      // Method dropdown: listbox stays inside the viewport, conditional fields render.
      await page.getByRole('button', { name: 'Refund method' }).click({ timeout: 5000 });
      const methodList = page.locator('[role="listbox"]:visible');
      await expect(methodList, 'method listbox opens').toBeVisible({ timeout: 5000 });
      await expectPopupInsideViewport(methodList, w, MOBILE_H);
      await page.getByRole('option', { name: 'Mobile Banking' }).click({ timeout: 5000 });
      await expect(page.getByText('Provider', { exact: true }), 'method detail group renders').toBeVisible();
      await expect(page.getByText('Transaction reference', { exact: true })).toBeVisible();

      // Approving-admin dropdown: same containment rule.
      await page.getByRole('button', { name: 'Approving admin' }).click({ timeout: 5000 });
      const adminList = page.locator('[role="listbox"]:visible');
      await expect(adminList, 'admin listbox opens').toBeVisible({ timeout: 5000 });
      await expectPopupInsideViewport(adminList, w, MOBILE_H);
      await page.getByRole('option', { name: 'Dev Admin' }).click({ timeout: 5000 });

      await page.locator('textarea').fill('Mobile refund audit probe — reviewed, never submitted');
      const review = page.getByRole('button', { name: 'Review refund' });
      await expect(review, 'submit enabled once the form is complete').toBeEnabled({ timeout: 10000 });
      await review.scrollIntoViewIfNeeded();
      await review.click({ timeout: 10000 });

      // --- Confirm step ---
      const confirm = page.locator('[role="dialog"]:has(h3:text("Issue this refund?"))');
      await expect(confirm).toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(350);
      await expectContained(confirm, w, MOBILE_H);
      const confirmBtn = confirm.getByRole('button', { name: 'Issue refund' });
      await expect(confirmBtn, 'confirm action visible').toBeVisible();
      expect(await inViewport(confirmBtn), 'confirm action reachable without clipping').toBe(true);
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'refunds-confirm-390.png') });
      }

      // Never submit: cancel out and prove the wizard is untouched.
      await confirm.getByRole('button', { name: 'Cancel' }).click({ timeout: 5000 });
      await expect(confirm).toBeHidden({ timeout: 5000 });
      await expect(page.getByRole('heading', { level: 1, name: 'Issue Refund' })).toBeVisible();

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  test('tablet 768 cards + desktop 1280 table, dialog, shared tabs and global refunds intact', async ({ browser }) => {
    test.setTimeout(300000);

    // Tablet 768: still the card list (lg is 1024), no horizontal scroll.
    {
      const ctx = await browser.newContext({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await staffLogin(page);
      await gotoTab(page, BMR);
      expect(await page.locator(`${CARD} li:visible`).count(), 'cards at tablet').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'table hidden at tablet').toBe(0);
      expect(await docOverflow(page), 'tablet overflow').toBeLessThanOrEqual(1);
      await page.screenshot({ path: path.join(SHOTS, 'refunds-tablet-768.png'), fullPage: true });
      await ctx.close();
    }

    // Desktop 1280: the table returns with all five columns and the ADMIN entry.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoTab(page, BMR);
      await expect(page.locator('main table')).toBeVisible({ timeout: 15000 });
      for (const label of ['Date', 'Amount', 'Method', 'Reason', 'Status']) {
        await expect(page.locator('main table thead th').filter({ hasText: label }).first()).toBeVisible();
      }
      expect(await page.locator(`${CARD} li:visible`).count(), 'cards hidden at desktop').toBe(0);
      expect(await docOverflow(page), 'desktop overflow').toBeLessThanOrEqual(1);
      await page.locator('main button:visible').filter({ hasText: /New Refund/ }).first().click({ timeout: 10000 });
      const dlg = page.locator('[role="dialog"]:has(h3:text("Refund a payment"))');
      await expect(dlg).toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(350);
      await expectContained(dlg, 1280, 800);
      await page.keyboard.press('Escape');
      await expect(dlg).toBeHidden({ timeout: 5000 });
      await page.screenshot({ path: path.join(SHOTS, 'refunds-desktop-1280.png'), fullPage: true });
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    }
  });

  // Negative control: the tabs sharing components/bmr/tabs.tsx (dev charges,
  // registration charges) and the global Refunds list must keep their mobile
  // card lists after the Refunds tab change.
  test('negative control 390px — dev charges, registration charges and global refunds cards intact', async ({
    browser,
  }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({ viewport: { width: 390, height: MOBILE_H }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await staffLogin(page);

    await gotoTab(page, CONTROL_BMR, 'dev-charges');
    expect(await page.locator(`${CARD} li:visible`).count(), 'dev charges cards intact').toBeGreaterThanOrEqual(1);
    expect(await page.locator('main table:visible').count(), 'dev charges table hidden').toBe(0);
    expect(await docOverflow(page), 'dev charges overflow').toBeLessThanOrEqual(1);

    await gotoTab(page, CONTROL_BMR, 'registration-charges');
    expect(await page.locator(`${CARD} li:visible`).count(), 'registration charges cards intact')
      .toBeGreaterThanOrEqual(1);
    expect(await page.locator('main table:visible').count(), 'registration charges table hidden').toBe(0);
    expect(await docOverflow(page), 'registration charges overflow').toBeLessThanOrEqual(1);

    await page.goto(BASE + '/financial/refunds');
    await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
    expect(await page.locator(`${CARD} li:visible`).count(), 'global refunds cards intact').toBeGreaterThanOrEqual(1);
    expect(await page.locator('main table:visible').count(), 'global refunds table hidden').toBe(0);
    expect(await docOverflow(page), 'global refunds overflow').toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, 'refunds-global-390.png'), fullPage: true });

    // React intermittently logs a dev-mode hydration warning ("A tree hydrated
    // but some attributes of the server rendered HTML didn't match…") on these
    // *unaudited* cross-surface pages. It is unrelated to the refunds surfaces
    // audited here, so only that message is filtered; everything else is
    // asserted strictly (the refunds surfaces themselves are held to zero
    // console errors in the width and admin tests above).
    const noise = 'A tree hydrated but some attributes of the server rendered HTML';
    expect(cerrs.filter((t) => !t.includes(noise)), 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });
});



