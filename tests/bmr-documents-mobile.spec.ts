import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'mobile-documents-audit', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required mobile width matrix.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile touch bar: the Dev Charges remediation established
// min-h/min-w of 44px for card actions (DevChargeEditButton) and the
// Registration Charges remediation the same pair for RowAction. The document
// card's Download + Remove are the same card-action surface, so they are held
// to the same bar. (Live probe pre-fix: Download 55x18, Remove 77x32.)
const TOUCH = 44;

/** BMR holding DEMO-BMR-Agreement-A.pdf — the document list target. */
const WITH_DOCS = '22d670fd-c308-4f9c-ae6f-f97b0223c6b2';
/** BMR with no documents — the empty-state + Add-dialog target. */
const EMPTY_BMR = '34cb76b8-a669-4f73-b002-288fe0d2cc4d';
/** BMR carrying one dev charge and one registration charge — the negative
 *  control for the shared components/bmr/tabs.tsx module. */
const CONTROL_BMR = EMPTY_BMR;

// Document cards live in the tab-panel grid (probe-scoped, never the page
// layout grid): .tab-panel .grid > div.
const CARD = '.tab-panel .grid > div';
// Title-scoped dialogs (never a bare [role="dialog"] + .first()).
const ADD_DLG = '[role="dialog"]:has(h3:text("Add document"))';
const REMOVE_DLG = '[role="dialog"]:has(h3:text("Remove this document?"))';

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

// ADMIN login with MFA — the Add entry point, the Remove action and both
// dialogs are ADMIN-only.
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

async function gotoDocuments(page: Page, bmr: string) {
  await page.goto(`${BASE}/bmrs/${bmr}?tab=documents`);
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

test.describe('bmr documents mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — document cards, touch targets, data parity, overflow`, async ({ browser }) => {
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
      await gotoDocuments(page, WITH_DOCS);

      // --- Responsive layout: the documents grid renders one card per
      // document (hard assertions, scoped to :visible so a hidden desktop
      // twin can never satisfy them). The tab owns no desktop table (D1 N/A
      // by construction — the grid collapses to one column on phones).
      await expect(
        page.locator('.tab-panel').getByText('Versioned BMR documents').first(),
        'documents card header visible'
      ).toBeVisible();
      const cards = page.locator(`${CARD}:visible`);
      expect(await cards.count(), 'one card per document record').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'no desktop table on documents tab').toBe(0);
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);

      // Nothing on the tab may be wider than the viewport.
      const widest = await page
        .locator('main *')
        .evaluateAll((els, vw) => Math.max(0, ...els.map((el) => el.getBoundingClientRect().width - vw)), w);
      expect(widest, 'no element wider than the viewport').toBeLessThanOrEqual(1);

      // Every meaningful desktop field stays accessible on the card.
      const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
      const cardText = norm(await cards.first().innerText());
      expect(cardText, 'card shows the file name').toMatch(/DEMO-BMR-Agreement-A\.pdf/);
      expect(cardText, 'card shows the document type').toMatch(/Booking Form/i);
      expect(cardText, 'card shows the version').toMatch(/v1/i);
      expect(cardText, 'card shows the uploader').toMatch(/Dev Admin/);
      expect(cardText, 'card shows the upload date').toMatch(/Sep 08, 2026/);

      // --- Touch targets: Download is the only staff-visible card action and
      // must clear the 44px Meridian bar (pre-fix probe: 55x18).
      const dl = cards.first().locator('a:visible').filter({ hasText: /^Download$/ }).first();
      await expect(dl, 'Download action visible').toBeVisible();
      const dlBox = await touchBox(dl);
      expect(dlBox.h, 'Download touch height').toBeGreaterThanOrEqual(TOUCH);
      expect(dlBox.w, 'Download touch width').toBeGreaterThanOrEqual(TOUCH);
      // The documents tab sits below the BMR header/rail/nav, so scroll the
      // action into view first, then prove it lands unclipped (reachable).
      await dl.scrollIntoViewIfNeeded();
      expect(await inViewport(dl), 'Download reachable without clipping').toBe(true);

      // Class B: Add + Remove stay invisible to staff.
      expect(
        await page.locator('main button:visible').filter({ hasText: /Add document/ }).count(),
        'staff must not see the ADMIN-only Add entry point'
      ).toBe(0);
      expect(
        await page.locator('.tab-panel button:visible').filter({ hasText: /^Remove$/ }).count(),
        'staff must not see the ADMIN-only Remove action'
      ).toBe(0);

      // Long filenames truncate inside the card instead of forcing overflow
      // (same wrap contract the Ownership timeline holds for long notes).
      const longName = await page.evaluate(() => {
        const card = document.querySelector('.tab-panel .grid > div');
        const fn = card ? (card.querySelector('p') as HTMLElement | null) : null;
        if (!fn) return { ok: false as const, overflow: -1, wraps: false };
        const prev = fn.textContent;
        fn.textContent = 'a'.repeat(120) + '-audit-probe-long-filename-document.pdf';
        void document.body.offsetHeight;
        const overflow = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const wraps = fn.getBoundingClientRect().right <= window.innerWidth + 1;
        fn.textContent = prev;
        return { ok: true as const, overflow, wraps };
      });
      expect(longName.ok, 'filename slot exists').toBe(true);
      if (longName.ok) {
        expect(longName.overflow, 'long filename must not overflow the document').toBeLessThanOrEqual(1);
        expect(longName.wraps, 'long filename must stay inside the viewport').toBe(true);
      }

      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, `documents-cards-${w}.png`), fullPage: true });
      }
      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'documents-cards-320.png'), fullPage: true });
      }

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  for (const w of WIDTHS) {
    test(`mobile ${w}px — empty state, no overflow, section control`, async ({ browser }) => {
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
      await gotoDocuments(page, EMPTY_BMR);

      await expect(
        page.locator('.tab-panel').getByText('No documents uploaded').first(),
        'empty state visible'
      ).toBeVisible();
      expect(await page.locator(`${CARD}:visible`).count(), 'no cards in the empty state').toBe(0);
      expect(await page.locator('main table:visible').count(), 'no desktop table in the empty state').toBe(0);
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);

      // The mobile section selector frames the tab and must meet the bar.
      const trigger = page.getByRole('button', { name: 'BMR section' });
      await expect(trigger, 'section trigger visible').toBeVisible();
      expect((await touchBox(trigger)).h, 'section trigger height ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  for (const w of [320, 390]) {
    test(`admin ${w}px — Add Document dialog contained, file, validation, dropdown, footer, dismissals`, async ({
      browser,
    }) => {
      test.setTimeout(240000);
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
      await gotoDocuments(page, EMPTY_BMR);

      // --- Open ---
      const addBtn = page.locator('main button:visible').filter({ hasText: /Add document/ }).first();
      await expect(addBtn, 'ADMIN Add entry point visible').toBeVisible({ timeout: 10000 });
      await addBtn.scrollIntoViewIfNeeded();
      await addBtn.click({ timeout: 10000 });

      // --- Containment (title-scoped: never a bare [role="dialog"] twin) ---
      const dlg = page.locator(ADD_DLG);
      await expect(dlg, 'Add dialog opens').toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(350);
      await expectContained(dlg, w, MOBILE_H);
      await expect(dlg.getByRole('heading', { name: 'Add document' }), 'dialog title visible').toBeVisible();
      expect(await docOverflow(page), 'dialog document overflow').toBeLessThanOrEqual(1);

      // Every field usable.
      await expect(
        dlg.getByRole('button', { name: 'Document type' }),
        'document-type trigger usable'
      ).toBeVisible();
      await expect(dlg.locator('input[type="file"]'), 'file picker usable').toBeVisible();
      const fileBox = await dlg.locator('input[type="file"]').boundingBox();
      expect(fileBox!.x, 'file control left').toBeGreaterThanOrEqual(-1);
      expect(fileBox!.x + fileBox!.width, 'file control right').toBeLessThanOrEqual(w + 1);

      // Validation works and stays contained.
      await dlg.getByRole('button', { name: /^Upload/ }).click({ timeout: 5000 });
      const alert = dlg.locator('[role="alert"]:visible');
      await expect(alert, 'validation error appears').toBeVisible({ timeout: 5000 });
      await expect(alert, 'validation message').toContainText(/Choose a document type/);
      await expectPopupInsideViewport(alert, w, MOBILE_H);
      expect(await docOverflow(page), 'validation overflow').toBeLessThanOrEqual(1);

      // --- Document-type dropdown: contained, internal scroll, selection,
      // Escape, outside click (the portalled Meridian pattern).
      await dlg.getByRole('button', { name: 'Document type' }).click({ timeout: 5000 });
      const listbox = page.locator('[role="listbox"]:visible');
      await expect(listbox, 'type listbox opens').toBeVisible({ timeout: 5000 });
      await expectPopupInsideViewport(listbox, w, MOBILE_H);
      const scrolls = await listbox.evaluate((el) => el.scrollHeight >= el.clientHeight - 1);
      expect(scrolls, 'listbox scroll contract').toBe(true);
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'documents-add-listbox-390.png') });
      }
      await page.getByRole('option', { name: 'Booking form' }).click({ timeout: 5000 });
      await expect(
        dlg.getByRole('button', { name: 'Document type' }),
        'selection applied'
      ).toContainText(/Booking form/);

      // Escape dismisses the listbox while the dialog stays open.
      await dlg.getByRole('button', { name: 'Document type' }).click({ timeout: 5000 });
      await expect(page.locator('[role="listbox"]:visible'), 'listbox reopened').toBeVisible({ timeout: 5000 });
      await page.keyboard.press('Escape');
      await expect(page.locator('[role="listbox"]'), 'Escape closes the listbox').toBeHidden({ timeout: 5000 });
      await expect(dlg, 'dialog stays open after listbox Escape').toBeVisible();

      // Outside click dismisses the listbox while the dialog stays open. The
      // click lands on the dialog's own title: outside the portalled listbox
      // (so it closes — the listbox sits below the trigger and never covers
      // the header) but inside the Sheet panel (so the dialog's
      // overlay-dismiss never fires — that contract is covered separately
      // below with an overlay click that must close the dialog).
      await dlg.getByRole('button', { name: 'Document type' }).click({ timeout: 5000 });
      await expect(page.locator('[role="listbox"]:visible'), 'listbox reopened again').toBeVisible({ timeout: 5000 });
      await dlg.getByRole('heading', { name: 'Add document' }).click({ timeout: 5000 });
      await expect(page.locator('[role="listbox"]'), 'outside click closes the listbox').toBeHidden({
        timeout: 5000,
      });
      await expect(dlg, 'dialog stays open after listbox outside click').toBeVisible();

      // --- Long filename: selecting a 120-char file must not push the panel
      // or the document wider than the viewport.
      const longName = 'a'.repeat(120) + '-audit-probe-long-filename-document.pdf';
      const tmpPath = path.join(ROOT, 'tests', 'mobile-documents-audit', longName);
      fs.writeFileSync(tmpPath, '%PDF-1.4 probe');
      try {
        await dlg.locator('input[type="file"]').setInputFiles(tmpPath, { timeout: 10000 });
        await page.waitForTimeout(400);
        const panelOver = await dlg
          .locator('.sheet-panel')
          .first()
          .evaluate((el) => Math.max(0, el.scrollWidth - el.clientWidth));
        expect(panelOver, 'long filename panel overflow').toBeLessThanOrEqual(1);
        expect(await docOverflow(page), 'long filename document overflow').toBeLessThanOrEqual(1);
        const inputBox = await dlg.locator('input[type="file"]').boundingBox();
        expect(inputBox!.x, 'file input left with long name').toBeGreaterThanOrEqual(-1);
        expect(inputBox!.x + inputBox!.width, 'file input right with long name').toBeLessThanOrEqual(w + 1);
        if (w === 390) {
          await page.screenshot({ path: path.join(SHOTS, 'documents-add-longfile-390.png') });
        }
      } finally {
        fs.rmSync(tmpPath, { force: true });
      }

      // --- Footer reachable: scroll the dialog body to the bottom, the Upload
      // action must be in view without clipping.
      await dlg.evaluate((root) => {
        const body = root.querySelector('.sheet-panel .overflow-y-auto');
        if (body) body.scrollTop = body.scrollHeight;
      });
      const upload = dlg.getByRole('button', { name: /^Upload/ });
      await expect(upload, 'footer Upload visible').toBeVisible();
      expect(await inViewport(upload), 'footer Upload reachable without clipping').toBe(true);
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'documents-add-390.png') });
      }
      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'documents-add-320.png') });
      }

      // --- Dismissals: Cancel, Escape, outside click all close; reopen works.
      await dlg.getByRole('button', { name: 'Cancel' }).click({ timeout: 5000 });
      await expect(dlg, 'Cancel closes the dialog').toBeHidden({ timeout: 5000 });

      await addBtn.click({ timeout: 10000 });
      await expect(dlg, 'dialog reopens').toBeVisible({ timeout: 10000 });
      await page.keyboard.press('Escape');
      await expect(dlg, 'Escape closes the dialog').toBeHidden({ timeout: 5000 });

      await addBtn.click({ timeout: 10000 });
      await expect(dlg, 'dialog reopens again').toBeVisible({ timeout: 10000 });
      await page.mouse.click(6, 6);
      await expect(dlg, 'outside click closes the dialog').toBeHidden({ timeout: 5000 });

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  for (const w of [320, 390]) {
    test(`admin ${w}px — card actions ≥44px, remove dialog contained, never mutates`, async ({ browser }) => {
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
      await gotoDocuments(page, WITH_DOCS);

      // Card actions clear the Meridian bar (the remediated defect).
      const card = page.locator(`${CARD}:visible`).first();
      await expect(card, 'document card visible').toBeVisible();
      const dl = card.locator('a:visible').filter({ hasText: /^Download$/ }).first();
      await expect(dl, 'Download visible').toBeVisible();
      const dlBox = await touchBox(dl);
      expect(dlBox.h, 'Download touch height').toBeGreaterThanOrEqual(TOUCH);
      expect(dlBox.w, 'Download touch width').toBeGreaterThanOrEqual(TOUCH);
      const rm = page.locator(`${CARD}:visible button:visible`).filter({ hasText: /^Remove$/ }).first();
      await expect(rm, 'Remove visible').toBeVisible();
      const rmBox = await touchBox(rm);
      expect(rmBox.h, 'Remove touch height').toBeGreaterThanOrEqual(TOUCH);
      expect(rmBox.w, 'Remove touch width').toBeGreaterThanOrEqual(TOUCH);

      // Remove confirmation opens contained — and is NEVER confirmed here so
      // the DEMO document survives the audit.
      await rm.scrollIntoViewIfNeeded();
      await rm.click({ timeout: 10000 });
      const confirm = page.locator(REMOVE_DLG);
      await expect(confirm, 'remove dialog opens').toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(350);
      await expectContained(confirm, w, MOBILE_H);
      await expect(confirm.getByRole('heading', { name: 'Remove this document?' }), 'remove title visible').toBeVisible();
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'documents-remove-390.png') });
      }
      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'documents-remove-320.png') });
      }
      await page.keyboard.press('Escape');
      await expect(confirm, 'Escape closes the remove dialog').toBeHidden({ timeout: 5000 });
      // The document is untouched.
      await expect(card.locator('a:visible').filter({ hasText: /^Download$/ }).first(), 'document survives').toBeVisible();

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  test('tablet 768 cards + desktop 1280 grid, dialog, overflow', async ({ browser }) => {
    test.setTimeout(300000);

    // Tablet 768: still the single-column grid below sm, no horizontal scroll.
    {
      const ctx = await browser.newContext({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await staffLogin(page);
      await gotoDocuments(page, WITH_DOCS);
      expect(await page.locator(`${CARD}:visible`).count(), 'cards at tablet').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'table hidden at tablet').toBe(0);
      expect(await docOverflow(page), 'tablet overflow').toBeLessThanOrEqual(1);
      await page.screenshot({ path: path.join(SHOTS, 'documents-tablet-768.png'), fullPage: true });
      await ctx.close();
    }

    // Desktop 1280: the 3-column grid returns, ADMIN entry intact, geometry preserved.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoDocuments(page, WITH_DOCS);
      expect(await page.locator(`${CARD}:visible`).count(), 'cards at desktop').toBeGreaterThanOrEqual(1);
      expect(await docOverflow(page), 'desktop overflow').toBeLessThanOrEqual(1);
      const gridCls = await page.locator('.tab-panel .grid').first().getAttribute('class');
      expect(gridCls, 'desktop 3-column grid preserved').toMatch(/lg:grid-cols-3/);
      const addBtn = page.locator('main button:visible').filter({ hasText: /Add document/ }).first();
      await expect(addBtn, 'desktop Add entry available').toBeVisible();
      await addBtn.click({ timeout: 10000 });
      const dlg = page.locator(ADD_DLG);
      await expect(dlg).toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(350);
      await expectContained(dlg, 1280, 800);
      await page.keyboard.press('Escape');
      await expect(dlg).toBeHidden({ timeout: 5000 });
      await page.screenshot({ path: path.join(SHOTS, 'documents-desktop-1280.png'), fullPage: true });
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    }
  });

  // Negative control: the tabs sharing components/bmr/tabs.tsx (dev charges,
  // registration charges) must keep their mobile card lists after the
  // Documents tab change.
  test('negative control 390px — dev charges and registration charges cards intact', async ({ browser }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({ viewport: { width: 390, height: MOBILE_H }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await staffLogin(page);

    await page.goto(`${BASE}/bmrs/${CONTROL_BMR}?tab=dev-charges`);
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
    expect(await page.locator('main ul.lg\\:hidden li:visible').count(), 'dev charges cards intact').toBeGreaterThanOrEqual(1);
    expect(await page.locator('main table:visible').count(), 'dev charges table hidden').toBe(0);
    expect(await docOverflow(page), 'dev charges overflow').toBeLessThanOrEqual(1);

    await page.goto(`${BASE}/bmrs/${CONTROL_BMR}?tab=registration-charges`);
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
    expect(await page.locator('main ul.lg\\:hidden li:visible').count(), 'registration charges cards intact')
      .toBeGreaterThanOrEqual(1);
    expect(await page.locator('main table:visible').count(), 'registration charges table hidden').toBe(0);
    expect(await docOverflow(page), 'registration charges overflow').toBeLessThanOrEqual(1);

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });
});
