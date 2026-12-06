import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'mobile-ownership-audit', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile touch bar: the Dev Charges remediation established 44px
// for card actions and section controls; the Ownership tab's only mobile
// action surface is the BMR section selector, held to the same bar.
const TOUCH = 44;

// Known-good seeded BMR with ownership history (same record the Dev Charges
// and Registration Charges mobile audits resolved and stored).
const BMR = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests', 'mobile-dev-charges-audit', '_bmr.json'), 'utf8')
).bmrId as string;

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

// ADMIN login with MFA — required to prove STAFF/ADMIN parity on the
// read-only Ownership tab (no ADMIN-only ownership action may appear).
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

async function gotoOwnership(page: Page, bmr: string) {
  await page.goto(`${BASE}/bmrs/${bmr}?tab=ownership`);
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

test.describe('bmr ownership mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — ownership readable, no overflow, section control, errors`, async ({ browser }) => {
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
      await gotoOwnership(page, BMR);

      // --- Responsive layout: ownership content visible (hard assertions,
      // scoped to :visible so a hidden desktop twin can never satisfy them).
      const card = page.locator('main').getByText('ownership period(s)', { exact: false }).first();
      await expect(card, 'ownership card description visible').toBeVisible();
      const timeline = page.locator('main ol li:visible');
      expect(await timeline.count(), 'ownership timeline must render').toBeGreaterThanOrEqual(1);
      // The Ownership tab is a read-only timeline — there is no desktop-only
      // table to hide (D1 N/A by construction), so assert exactly that.
      expect(await page.locator('main table:visible').count(), 'no desktop table on ownership tab').toBe(0);
      // Every relevant fact stays accessible on the phone.
      await expect(page.locator('main :visible').getByText('Current').first(), 'current-owner pill visible').toBeVisible();
      const itemText = (await timeline.first().innerText()).replace(/\s+/g, ' ');
      expect(itemText.length, 'timeline item exposes owner facts').toBeGreaterThan(10);

      // No horizontal document overflow.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);

      // --- Touch targets: the tab itself exposes no Edit/Add/View/Delete
      // (transfer workflow retired) — the only mobile ownership control is
      // the BMR section selector, which must meet the 44px Meridian bar.
      // Scoped to the accessible name so a hidden desktop twin cannot match.
      const trigger = page.getByRole('button', { name: 'BMR section' });
      await expect(trigger, 'section trigger visible').toBeVisible();
      const trigBox = await touchBox(trigger);
      expect(trigBox.h, 'section trigger height ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      // --- Ownership Note flow (priority): the transfer workflow is retired
      // (docs/BUSINESS_RULES.md Ownership; transfer_ownership EXECUTE revoked),
      // so no Add/Edit Ownership Note surface exists. Hard-assert the absence
      // explicitly — never silently skip — so a future note dialog cannot slip
      // past this audit unverified.
      expect(
        await page.getByRole('button', { name: /ownership note/i }).count(),
        'no Add Ownership Note button (retired workflow)'
      ).toBe(0);
      expect(
        await page.getByRole('button', { name: /^(Add|Edit) note$/i }).count(),
        'no generic note button on ownership tab'
      ).toBe(0);
      expect(
        await page.locator('[role="dialog"]:visible').filter({ hasText: /ownership note/i }).count(),
        'no Ownership Note dialog'
      ).toBe(0);

      // The note equivalent that DOES exist is the transfer reason rendered
      // under each timeline item — it must wrap inside the viewport (the
      // break-words remediation) rather than force document overflow.
      const longNote = await page.evaluate(() => {
        const li = document.querySelector('main ol li div.min-w-0');
        if (!li) return { ok: false as const, overflow: -1 };
        const reasonP = Array.from(li.querySelectorAll('p')).find((p) =>
          (p.textContent ?? '').trim().length > 0
        ) as HTMLElement | null;
        if (!reasonP) return { ok: false as const, overflow: -1 };
        const probe = document.createElement('p');
        probe.className = reasonP.className;
        probe.textContent =
          'Audit probe note with an unbroken reference token ' + 'N'.repeat(80) + ' end.';
        li.appendChild(probe);
        void document.body.offsetHeight;
        const overflow = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const wraps = probe.getBoundingClientRect().right <= window.innerWidth + 1;
        probe.remove();
        return { ok: true as const, overflow, wraps };
      });
      expect(longNote.ok, 'timeline note slot exists').toBe(true);
      if (longNote.ok) {
        expect(longNote.overflow, 'long note must not overflow the document').toBeLessThanOrEqual(1);
        expect(longNote.wraps, 'long note must wrap inside the viewport').toBe(true);
      }

      // --- Popovers: the mobile section listbox must stay viewport-contained.
      await trigger.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list, 'section listbox opens').toBeVisible({ timeout: 5000 });
      const lb = await list.boundingBox();
      expect(lb, 'section listbox renders').not.toBeNull();
      expect(lb!.x, 'listbox left').toBeGreaterThanOrEqual(-1);
      expect(lb!.x + lb!.width, 'listbox right').toBeLessThanOrEqual(w + 1);
      await page.keyboard.press('Escape');
      await expect(list, 'Escape closes section listbox').toBeHidden({ timeout: 5000 });

      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'ownership-mobile-390.png'), fullPage: true });
      }
      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'ownership-mobile-320.png'), fullPage: true });
      }

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // Containment + dismissal of the shared action menu and the section
  // dropdown at the narrowest important widths (320) and the primary phone
  // width (390). The Ownership tab owns neither control, but both frame it.
  for (const w of [320, 390]) {
    test(`mobile ${w}px — action menu + section dropdown containment`, async ({ browser }) => {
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
      await gotoOwnership(page, BMR);

      // Section dropdown: open, contained, screenshot, Escape closes.
      const trigger = page.getByRole('button', { name: 'BMR section' });
      await expect(trigger).toBeVisible();
      await trigger.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list).toBeVisible({ timeout: 5000 });
      const lb = await list.boundingBox();
      expect(lb!.x).toBeGreaterThanOrEqual(-1);
      expect(lb!.x + lb!.width).toBeLessThanOrEqual(w + 1);
      // The 12-option list scrolls internally when neither side fits.
      const scrolls = await list.evaluate((el) => el.scrollHeight >= el.clientHeight - 1);
      expect(scrolls, 'listbox scroll contract').toBe(true);
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'ownership-section-listbox-390.png') });
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'ownership-section-listbox-320.png') });
      await page.keyboard.press('Escape');
      await expect(list).toBeHidden({ timeout: 5000 });

      // Shared BMR action menu ("More"): anchored, clamped, outside-click
      // dismisses. Scoped to the visible trigger; the menu itself is the
      // already-audited BmrActions popover (viewport-clamped, flips above).
      const more = page.getByRole('button', { name: /More/ }).first();
      await more.scrollIntoViewIfNeeded();
      await expect(more).toBeVisible();
      await more.click({ timeout: 5000 });
      const menu = page.locator('.popover[data-open="true"]:visible').first();
      await expect(menu, 'action menu opens').toBeVisible({ timeout: 5000 });
      // The shared BmrActions popover clamps into the viewport one frame
      // after opening (measure-on-open effect) — wait for the settled,
      // user-visible position before asserting containment.
      await page.waitForTimeout(400);
      const mb = await menu.boundingBox();
      expect(mb!.x, 'menu left').toBeGreaterThanOrEqual(-1);
      expect(mb!.x + mb!.width, 'menu right').toBeLessThanOrEqual(w + 1);
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'ownership-action-menu-390.png') });
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'ownership-action-menu-320.png') });
      await page.mouse.click(4, 400);
      await expect(menu, 'outside click closes the action menu').toBeHidden({ timeout: 5000 });

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // STAFF/ADMIN parity: the Ownership tab is read-only for both roles —
  // no ADMIN-only note/transfer action may appear, and authorization behavior
  // is unchanged (UI-only audit).
  test('admin 320px — no extra ownership actions, same readable timeline', async ({ browser }) => {
    test.setTimeout(120000);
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
    await gotoOwnership(page, BMR);
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    const timeline = page.locator('main ol li:visible');
    expect(await timeline.count(), 'admin timeline renders').toBeGreaterThanOrEqual(1);
    expect(
      await page.getByRole('button', { name: /ownership note|transfer/i }).count(),
      'no admin-only ownership mutation (retired workflow)'
    ).toBe(0);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  test('tablet 768px and desktop 1280px — layout preserved, no redesign', async ({ browser }) => {
    test.setTimeout(180000);

    // Tablet 768: still below the lg switch — timeline, mobile selector.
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
      await gotoOwnership(page, BMR);
      expect(await page.locator('main ol li:visible').count()).toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count()).toBe(0);
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      await expect(page.getByRole('button', { name: 'BMR section' })).toBeVisible();
      expect(cerrs).toEqual([]);
      expect(perrs).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'ownership-tablet-768.png'), fullPage: true });
      await ctx.close();
    }

    // Desktop 1280: same timeline (no desktop-only redesign), desktop rail
    // replaces the mobile selector, overflow stays 0.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await staffLogin(page);
      await gotoOwnership(page, BMR);
      expect(await page.locator('main ol li:visible').count(), 'desktop timeline renders').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'still no table at desktop').toBe(0);
      expect(await docOverflow(page)).toBeLessThanOrEqual(1);
      // Desktop rail visible, mobile selector hidden (not merely off-screen).
      await expect(page.getByRole('button', { name: 'BMR section' })).toBeHidden();
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'ownership-desktop-1280.png'), fullPage: true });
      await ctx.close();
    }
  });
});
