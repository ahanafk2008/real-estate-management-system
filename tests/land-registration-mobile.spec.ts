import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'land-registration-audit', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required mobile width matrix (phones). 768/1280 are the non-regression
// surfaces.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
// Meridian mobile touch threshold established by the Dev Charges, Registration
// Charges and Refunds remediations: every card action and the card title are
// >= 44px; the BMR create/record/payment primary-flow footer buttons carry
// min-h-11 sm:min-h-0 (44px below sm, unchanged above).
const TOUCH = 44;
const MOBILE_H = 844;

// Resolved by tests/land-registration-audit/probe-mobile.mjs (first record).
const IDS = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests', 'land-registration-audit', '_ids.json'), 'utf8')
) as { reg: string; bmr: string };

// Mobile card list on /land-registration (desktop table lives in hidden lg:block).
const LIST_CARDS = 'main ul.lg\\:hidden';
const LIST_URL = '/land-registration';
const TAB_URL = `/bmrs/${IDS.bmr}?tab=land-registration`;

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

async function staffLogin(page: Page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}

// ADMIN login with MFA — required for the Policy B deed controls (View
// deed / View Deed / Replace deed) to render at all.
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

async function goto(page: Page, url: string) {
  await page.goto(BASE + url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  await page.waitForTimeout(400);
}

async function height(loc: Locator): Promise<number> {
  const box = await loc.boundingBox();
  return box ? Math.round(box.height) : 0;
}

async function docOverflow(page: Page): Promise<number> {
  return page.evaluate(() =>
    Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
  );
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 160));
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 160)));
  return errors;
}

// ---------------------------------------------------------------------------
// 1-9) STAFF width sweep: list cards, create form and BMR tab at every
// required mobile width. Pre-fix these failed on the 26-36px targets.
// ---------------------------------------------------------------------------
for (const w of WIDTHS) {
  test(`mobile ${w}: list/new/BMR-tab meet the touch bar with no overflow`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: MOBILE_H });
    const errors = watchErrors(page);
    await staffLogin(page);

    // ---- /land-registration (mobile cards) ----
    await goto(page, LIST_URL);
    const cards = page.locator(LIST_CARDS);
    await expect(cards).toBeVisible();
    await expect(page.locator('main table:visible')).toHaveCount(0);

    const cardCount = await cards.locator('li').count();
    expect(cardCount).toBeGreaterThan(0);
    for (let i = 0; i < cardCount; i++) {
      const card = cards.locator('li').nth(i);
      // Card title (deed number) is the card's record tap target.
      expect(await height(card.locator('a[href^="/land-registration/"]').first())).toBeGreaterThanOrEqual(TOUCH);
      expect(await height(card.getByRole('link', { name: 'Details' }))).toBeGreaterThanOrEqual(TOUCH);
      // Policy B for STAFF: neutral deed state, no dead document link.
      await expect(card.getByText('Deed on file').first()).toBeVisible();
      expect(await card.locator('a', { hasText: 'View deed' }).count()).toBe(0);
    }
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, `spec-list-${w}.png`) });

    // ---- /land-registration/new: footer + search controls ----
    await goto(page, '/land-registration/new');
    const save = page.getByRole('button', { name: /Save Registration/ });
    await expect(save).toBeVisible();
    expect(await height(save)).toBeGreaterThanOrEqual(TOUCH);
    expect(await height(page.getByRole('button', { name: 'Back', exact: true }))).toBeGreaterThanOrEqual(TOUCH);
    expect(await height(page.getByRole('button', { name: 'Find' }))).toBeGreaterThanOrEqual(TOUCH);

    const unitTrigger = page.locator('main button[aria-haspopup="listbox"]').first();
    expect(await height(unitTrigger)).toBeGreaterThanOrEqual(TOUCH);
    if (w === 320 || w === 390) {
      await unitTrigger.click();
      const listbox = page.getByRole('listbox').first();
      await expect(listbox).toBeVisible();
      const lb = await listbox.boundingBox();
      expect(lb).not.toBeNull();
      expect(lb!.x).toBeGreaterThanOrEqual(-1);
      expect(lb!.x + lb!.width).toBeLessThanOrEqual(w + 1);
      expect(lb!.y).toBeGreaterThanOrEqual(-1);
      expect(lb!.y + lb!.height).toBeLessThanOrEqual(MOBILE_H + 1);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toHaveCount(0);
    }
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, `spec-new-${w}.png`) });

    // ---- BMR ?tab=land-registration: the Registrations card ----
    await goto(page, TAB_URL);
    const viewReg = page.getByRole('link', { name: 'View Registration' }).first();
    await expect(viewReg).toBeVisible();
    expect(await height(viewReg)).toBeGreaterThanOrEqual(TOUCH);
    const tabTitle = page.locator('main a[href^="/land-registration/"]:visible').first();
    await expect(tabTitle).toBeVisible();
    expect(await height(tabTitle)).toBeGreaterThanOrEqual(TOUCH);
    // STAFF: neutral deed state only; the ADMIN-only download link is absent.
    await expect(page.getByText('Deed on file').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'View Deed' })).toHaveCount(0);
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, `spec-tab-${w}.png`) });

    expect(errors).toEqual([]);
  });
}

// ---------------------------------------------------------------------------
// 10) BMR More menu: open popover is clamped inside the viewport; closed
// popover is fully inert (the pre-existing protruding closed geometry is a
// ghost rect, not a control — see REPORT-MOBILE.md).
// ---------------------------------------------------------------------------
test('More menu is clamped and inert at 320/390 (staff)', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 320, height: MOBILE_H });
  await staffLogin(page);

  for (const w of [320, 390]) {
    await page.setViewportSize({ width: w, height: MOBILE_H });
    await goto(page, TAB_URL);
    await page.getByRole('button', { name: /^More/ }).first().click();
    const pop = page.locator('.popover[data-open="true"]');
    await expect(pop).toHaveCount(1);
    // The clamp is applied in an effect after the first paint, so poll until
    // the anchored geometry settles (the transient pre-clamp frame can
    // protrude ~6px; the settled popover must be fully inside).
    await expect
      .poll(
        async () => {
          const b = await pop.boundingBox();
          if (!b) return 'no-box';
          return b.x >= -1 && b.x + b.width <= w + 1 ? 'settled' : `x=${b.x.toFixed(1)} r=${(b.x + b.width).toFixed(1)}`;
        },
        { timeout: 3000 }
      )
      .toBe('settled');
    const box = await pop.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(w + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    await expect(pop.getByRole('link', { name: 'View properties' })).toBeVisible();
    await expect(pop.getByRole('link', { name: 'View payments' })).toBeVisible();
    // Menu rows keep the accepted 36px band (never the pre-fix row geometry).
    expect(await height(pop.getByRole('link', { name: 'View properties' }))).toBeGreaterThanOrEqual(32);
    await page.screenshot({ path: path.join(SHOTS, `spec-menu-${w}.png`) });
    await page.mouse.click(4, 4);
    await expect(pop).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// 11) ADMIN (MFA): Policy B deed controls render and are sized/contained.
// ---------------------------------------------------------------------------
test('admin 320/390: View deed / View Deed / Replace deed reachable and contained', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 320, height: MOBILE_H });
  await adminLogin(page);

  for (const w of [320, 390]) {
    await page.setViewportSize({ width: w, height: MOBILE_H });

    await goto(page, LIST_URL);
    const card = page.locator(LIST_CARDS + ' li').first();
    const viewDeed = card.getByRole('link', { name: 'View deed' });
    await expect(viewDeed).toBeVisible();
    expect(await height(viewDeed)).toBeGreaterThanOrEqual(TOUCH);
    expect(await height(card.getByRole('link', { name: 'Details' }))).toBeGreaterThanOrEqual(TOUCH);

    await goto(page, TAB_URL);
    const viewDeedTab = page.getByRole('link', { name: 'View Deed' }).first();
    await expect(viewDeedTab).toBeVisible();
    expect(await height(viewDeedTab)).toBeGreaterThanOrEqual(TOUCH);

    await goto(page, `/land-registration/${IDS.reg}`);
    const attach = page.getByRole('button', { name: /(Attach|Replace) deed/ }).first();
    await expect(attach).toBeVisible();
    await attach.click();
    const dialog = page.locator('[role="dialog"]:has(h3:text("deed document"))').first();
    await expect(dialog).toBeVisible();
    const panel = dialog.locator('.sheet-panel').first();
    const pb = await panel.boundingBox();
    expect(pb).not.toBeNull();
    expect(pb!.x).toBeGreaterThanOrEqual(-1);
    expect(pb!.x + pb!.width).toBeLessThanOrEqual(w + 1);
    expect(pb!.y).toBeGreaterThanOrEqual(-1);
    expect(pb!.y + pb!.height).toBeLessThanOrEqual(MOBILE_H + 1);
    // Close control keeps the 44px dialog target.
    expect(await height(dialog.locator('button').first())).toBeGreaterThanOrEqual(TOUCH);
    await page.screenshot({ path: path.join(SHOTS, `spec-attach-${w}.png`) });
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]:has(h3:text("deed document"))')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// 12) Tablet 768 + desktop 1280 non-regression.
// ---------------------------------------------------------------------------
test('tablet 768 and desktop 1280: no regression', async ({ page }) => {
  const errors = watchErrors(page);

  // 768 (below lg): cards; the primary-flow footer returns to the desktop band
  // above sm by design (min-h-11 sm:min-h-0).
  await page.setViewportSize({ width: 768, height: 900 });
  await staffLogin(page);
  await goto(page, LIST_URL);
  await expect(page.locator(LIST_CARDS)).toBeVisible();
  await expect(page.locator('main table:visible')).toHaveCount(0);
  expect(await height(page.locator(LIST_CARDS + ' li').first().getByRole('link', { name: 'Details' }))).toBeGreaterThanOrEqual(TOUCH);
  expect(await docOverflow(page)).toBeLessThanOrEqual(1);
  await goto(page, TAB_URL);
  expect(await height(page.getByRole('link', { name: 'View Registration' }).first())).toBeGreaterThanOrEqual(TOUCH);
  expect(await docOverflow(page)).toBeLessThanOrEqual(1);
  await goto(page, '/land-registration/new');
  const save = page.getByRole('button', { name: /Save Registration/ });
  await expect(save).toBeVisible();
  expect(await height(save)).toBeLessThanOrEqual(40);

  // 1280: list table returns, cards hidden; tab cards keep the >=44 actions.
  await page.setViewportSize({ width: 1280, height: 800 });
  await goto(page, LIST_URL);
  await expect(page.locator('main table').first()).toBeVisible();
  await expect(page.locator(LIST_CARDS)).toBeHidden();
  expect(await docOverflow(page)).toBeLessThanOrEqual(1);
  await goto(page, TAB_URL);
  await expect(page.getByRole('link', { name: 'View Registration' }).first()).toBeVisible();
  expect(await height(page.getByRole('link', { name: 'View Registration' }).first())).toBeGreaterThanOrEqual(TOUCH);
  expect(await docOverflow(page)).toBeLessThanOrEqual(1);

  expect(errors).toEqual([]);
});


