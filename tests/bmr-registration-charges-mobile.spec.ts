import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'mobile-reg-charges-audit', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required mobile width matrix.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
// Meridian mobile touch threshold: the Dev Charges remediation established
// min-h/min-w of 44px for card/table row actions (see DevChargeEditButton),
// and this spec holds Registration Charges to the same bar.
const TOUCH = 44;
const MOBILE_H = 844;

// Known-good BMR with registration charges (resolved from the live global
// Registration Charges page by tests/mobile-reg-charges-audit/probe.mjs).
const BMR = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests', 'mobile-reg-charges-audit', '_bmr.json'), 'utf8')
).bmrId as string;
// BMR whose registration charge is UNPAID so the ADMIN-only Void action is
// enabled (resolved by tests/mobile-reg-charges-audit/probe-dialogs.mjs).
const VOID_BMR = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests', 'mobile-reg-charges-audit', '_void-bmr.json'), 'utf8')
).bmrId as string;

// The mobile card list; the desktop table lives in a hidden lg:block wrapper.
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

// ADMIN login with MFA — required to prove the Class-B Void action renders.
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

async function gotoTab(page: Page, bmr: string) {
  await page.goto(`${BASE}/bmrs/${bmr}?tab=registration-charges`);
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
}

function docOverflow(page: Page) {
  return page.evaluate(
    () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
  );
}

/** Visible action button with an exact label, scoped to a container. */
function action(scope: Locator, label: string) {
  return scope.locator('button:visible').filter({ hasText: new RegExp(`^${label}$`) }).first();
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

async function inViewport(el: Locator) {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1;
  });
}

test.describe('bmr registration charges mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — cards visible, table hidden, touch targets, overflow, errors`, async ({ browser }) => {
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

      // Mobile content visible; desktop-only table hidden (hard assertions).
      const cards = page.locator(`${CARD} li:visible`);
      expect(await cards.count(), 'mobile card list must render').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'desktop table must be hidden').toBe(0);

      // No horizontal document overflow.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);

      // Required staff actions must be visible (scoped to visible elements so a
      // hidden desktop twin can never satisfy the assertion).
      const card = cards.first();
      const add = page.locator('main button:visible').filter({ hasText: /Add charge/ }).first();
      await expect(add, 'Add charge must be visible').toBeVisible({ timeout: 10000 });

      // The card title opens the Details dialog — it is a tap target too.
      const title = card.locator('button[aria-label^="View details for"]:visible').first();
      await expect(title, 'card title button visible').toBeVisible();
      const titleBox = await touchBox(title);
      expect(titleBox.h, 'card title height').toBeGreaterThanOrEqual(TOUCH);

      for (const label of ['Details', 'History', 'Edit']) {
        const b = action(card, label);
        await expect(b, `card action ${label} visible`).toBeVisible();
        const box = await touchBox(b);
        expect(box.h, `${label} height ≥ ${TOUCH}`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `${label} width ≥ ${TOUCH}`).toBeGreaterThanOrEqual(TOUCH);
      }

      // Permission guard: Void is ADMIN-only — staff must never see it.
      expect(await card.locator('button:visible').filter({ hasText: /^Void$/ }).count()).toBe(0);

      // Section dropdown (mobile nav) must stay viewport-contained.
      const trigger = page.getByRole('button', { name: 'BMR section' });
      await expect(trigger).toBeVisible();
      const trigBox = await touchBox(trigger);
      expect(trigBox.h, 'section trigger height').toBeGreaterThanOrEqual(TOUCH);
      await trigger.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list).toBeVisible({ timeout: 5000 });
      const lb = await list.boundingBox();
      expect(lb, 'section listbox renders').not.toBeNull();
      expect(lb!.x, 'listbox left').toBeGreaterThanOrEqual(-1);
      expect(lb!.x + lb!.width, 'listbox right').toBeLessThanOrEqual(w + 1);
      await page.keyboard.press('Escape');
      await expect(list, 'Escape closes section listbox').toBeHidden({ timeout: 5000 });

      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'regfix-mobile-390.png'), fullPage: true });
      }
      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'regfix-mobile-320.png'), fullPage: true });
      }

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }
});


// Dialog + dropdown containment and Escape/outside-click at the narrowest
// important widths (320) and the primary phone width (390).
for (const w of [320, 390]) {
  test(`mobile ${w}px — dialogs contained, dropdowns contained, Escape/outside-click`, async ({ browser }) => {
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

    // --- Add dialog: containment, footer reachability, charge-type dropdown ---
    const add = page.locator('main button:visible').filter({ hasText: /Add charge/ }).first();
    await add.click({ timeout: 10000 });
    const addDlg = page.locator('[role="dialog"]:has(h3:text("Add registration charge"))');
    await expect(addDlg).toBeVisible({ timeout: 10000 });
    await page.waitForTimeout(350);
    await expectContained(addDlg, w, MOBILE_H);
    const cancel = addDlg.getByRole('button', { name: 'Cancel' });
    const submit = addDlg.getByRole('button', { name: 'Add Charge' });
    await expect(cancel).toBeVisible();
    await expect(submit).toBeVisible();
    expect(await inViewport(cancel), 'Cancel reachable').toBe(true);
    expect(await inViewport(submit), 'Add Charge reachable').toBe(true);

    const trig = addDlg.locator('button[aria-haspopup="listbox"]').first();
    await trig.click({ timeout: 5000 });
    const lb = page.locator('[role="listbox"]:visible');
    await expect(lb).toBeVisible({ timeout: 5000 });
    const lbb = await lb.boundingBox();
    expect(lbb, 'charge-type listbox renders').not.toBeNull();
    expect(lbb!.x, 'listbox left').toBeGreaterThanOrEqual(-1);
    expect(lbb!.x + lbb!.width, 'listbox right').toBeLessThanOrEqual(w + 1);
    expect(lbb!.y, 'listbox top').toBeGreaterThanOrEqual(-1);
    expect(lbb!.y + lbb!.height, 'listbox bottom').toBeLessThanOrEqual(MOBILE_H + 1);
    if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'regfix-add-listbox-390.png') });
    await page.keyboard.press('Escape');
    await expect(lb, 'Escape closes the listbox first').toBeHidden({ timeout: 5000 });
    await expect(addDlg, 'dialog stays open after listbox Escape').toBeVisible();
    await page.keyboard.press('Escape');
    await expect(addDlg, 'Escape closes the dialog').toBeHidden({ timeout: 5000 });

    // Outside click closes the dialog.
    await add.click({ timeout: 5000 });
    await expect(addDlg).toBeVisible({ timeout: 10000 });
    if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'regfix-add-dialog-390.png') });
    await page.mouse.click(4, 4);
    await expect(addDlg, 'outside click closes the dialog').toBeHidden({ timeout: 5000 });

    // --- Edit dialog: containment + charge-type dropdown ---
    const edit = page.locator('main button:visible').filter({ hasText: /^Edit$/ }).first();
    await expect(edit).toBeVisible({ timeout: 10000 });
    const editBox = await touchBox(edit);
    expect(editBox.h, 'Edit height').toBeGreaterThanOrEqual(TOUCH);
    await edit.click({ timeout: 10000 });
    const editDlg = page.locator('[role="dialog"]:has(h3:text("Edit registration charge"))');
    await expect(editDlg).toBeVisible({ timeout: 10000 });
    await page.waitForTimeout(400);
    await expectContained(editDlg, w, MOBILE_H);
    const save = editDlg.getByRole('button', { name: 'Save Changes' });
    await expect(save).toBeVisible();
    expect(await inViewport(save), 'Save Changes reachable').toBe(true);
    const etrig = editDlg.locator('button[aria-haspopup="listbox"]').first();
    await etrig.click({ timeout: 5000 });
    const elb = page.locator('[role="listbox"]:visible');
    await expect(elb).toBeVisible({ timeout: 5000 });
    const elbb = await elb.boundingBox();
    expect(elbb!.x, 'edit listbox left').toBeGreaterThanOrEqual(-1);
    expect(elbb!.x + elbb!.width, 'edit listbox right').toBeLessThanOrEqual(w + 1);
    if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'regfix-edit-listbox-390.png') });
    await page.keyboard.press('Escape');
    await expect(elb).toBeHidden({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await expect(editDlg, 'Escape closes the edit dialog').toBeHidden({ timeout: 5000 });

    // --- Details dialog (card title tap) ---
    const title = page.locator('main button[aria-label^="View details for"]:visible').first();
    await title.click({ timeout: 10000 });
    const detDlg = page.locator('[role="dialog"]:has(h3:text("Registration Charge Details"))');
    await expect(detDlg).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(1200);
    await expectContained(detDlg, w, MOBILE_H);
    if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'regfix-details-dialog-390.png') });
    await page.keyboard.press('Escape');
    await expect(detDlg, 'Escape closes the details dialog').toBeHidden({ timeout: 5000 });

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });
}


// ADMIN-only Void action: 4-button cluster containment + Void dialog at 320.
test('admin 320px — Void action visible, ≥44px, dialog contained', async ({ browser }) => {
  test.setTimeout(180000);
  const ctx = await browser.newContext({
    viewport: { width: 320, height: MOBILE_H },
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  const cerrs: string[] = [];
  const perrs: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
  await adminLogin(page);
  await gotoTab(page, VOID_BMR);

  const cards = page.locator(`${CARD} li:visible`);
  expect(await cards.count(), 'mobile card list must render').toBeGreaterThanOrEqual(1);
  expect(await docOverflow(page)).toBeLessThanOrEqual(1);
  const card = cards.first();
  for (const label of ['Details', 'History', 'Edit', 'Void']) {
    const b = action(card, label);
    await expect(b, `admin card action ${label} visible`).toBeVisible();
    const box = await touchBox(b);
    expect(box.h, `${label} height ≥ ${TOUCH}`).toBeGreaterThanOrEqual(TOUCH);
    expect(box.w, `${label} width ≥ ${TOUCH}`).toBeGreaterThanOrEqual(TOUCH);
  }
  // This BMR's charge is UNPAID, so Void must be enabled (business rule:
  // charges with recorded payments render it disabled).
  const voidBtn = action(card, 'Void');
  await expect(voidBtn).toBeEnabled();
  await voidBtn.click({ timeout: 10000 });
  const voidDlg = page.locator('[role="dialog"]:has(h3:text("Void registration charge"))');
  await expect(voidDlg).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(400);
  await expectContained(voidDlg, 320, MOBILE_H);
  const vCancel = voidDlg.getByRole('button', { name: 'Cancel' });
  const vSubmit = voidDlg.getByRole('button', { name: 'Void Charge' });
  await expect(vCancel).toBeVisible();
  await expect(vSubmit).toBeVisible();
  expect(await inViewport(vCancel), 'Cancel reachable').toBe(true);
  expect(await inViewport(vSubmit), 'Void Charge reachable').toBe(true);
  await page.screenshot({ path: path.join(SHOTS, 'regfix-void-dialog-320.png') });
  await page.keyboard.press('Escape');
  await expect(voidDlg, 'Escape closes the void dialog').toBeHidden({ timeout: 5000 });

  expect(cerrs, 'console errors').toEqual([]);
  expect(perrs, 'page errors').toEqual([]);
  await ctx.close();
});


test('tablet 768px and desktop 1280px — layout switch + regressions', async ({ browser }) => {
  test.setTimeout(180000);

  // Tablet 768: still below the lg switch — cards, not the table.
  {
    const ctx = await browser.newContext({
      viewport: { width: 768, height: 1024 },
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
    expect(await page.locator(`${CARD} li:visible`).count()).toBeGreaterThanOrEqual(1);
    expect(await page.locator('main table:visible').count()).toBe(0);
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    const card = page.locator(`${CARD} li:visible`).first();
    const edit = action(card, 'Edit');
    await expect(edit).toBeVisible();
    expect((await touchBox(edit)).h).toBeGreaterThanOrEqual(TOUCH);
    expect(cerrs).toEqual([]);
    expect(perrs).toEqual([]);
    await page.screenshot({ path: path.join(SHOTS, 'regfix-tablet-768.png'), fullPage: true });
    await ctx.close();
  }

  // Desktop 1280: table visible, cards hidden, actions reachable, dialog OK.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await staffLogin(page);
    await gotoTab(page, BMR);
    await expect(page.locator('main table')).toBeVisible({ timeout: 15000 });
    expect(await page.locator(`${CARD} li:visible`).count(), 'cards hidden at desktop').toBe(0);
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    const table = page.locator('main table');
    for (const label of ['Details', 'History', 'Edit']) {
      await expect(action(table, label), `desktop action ${label} visible`).toBeVisible();
    }
    const add = page.locator('main button:visible').filter({ hasText: /Add charge/ }).first();
    await expect(add).toBeVisible();
    await add.click({ timeout: 10000 });
    const addDlg = page.locator('[role="dialog"]:has(h3:text("Add registration charge"))');
    await expect(addDlg).toBeVisible({ timeout: 10000 });
    await page.waitForTimeout(350);
    await expectContained(addDlg, 1280, 800);
    await page.keyboard.press('Escape');
    await expect(addDlg).toBeHidden({ timeout: 5000 });
    await page.screenshot({ path: path.join(SHOTS, 'regfix-desktop-1280.png'), fullPage: true });
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  }

  // Global Registration Charges page (shares the table component) at 1280.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await staffLogin(page);
    await page.goto(BASE + '/financial/registration-charges');
    await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('main table')).toBeVisible({ timeout: 15000 });
    expect(await page.locator(`${CARD} li:visible`).count()).toBe(0);
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    await expect(action(page.locator('main table'), 'Details'), 'global row action visible').toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, 'regfix-global-desktop-1280.png'), fullPage: true });
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  }
});

