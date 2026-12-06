import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'settings-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
// Settings-owned mobile touch bar (Meridian 44px). Shared Button sm/md
// (h-8/h-9) + the shared dialog footer + native inputs are NOT held to it —
// they are asserted for visibility/containment only, exactly like the sibling
// Activity / Trash / Documents suites do. Only whole-row links that ARE the
// Settings-owned control surface are held to 44px height.
const TOUCH = 44;
const TOKEN_80 = 'X'.repeat(80);

const HUB_ROWS = 'main a[href^="/account"]:visible, main a[href="/settings/notifications"]:visible, main a[href="/audit-logs"]:visible, main a[href="/trash"]:visible, main a[href="/api/export"]:visible';
const HUB_OPEN_ACCOUNT = 'main a[href="/account"]:visible';
const PROMOTE_DIALOG = '[role="dialog"]:visible';
const PREF_TZ_TRIGGER = 'main button:visible';

// ---------- auth ----------
function b32(s: string): Buffer {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const i = a.indexOf(ch);
    if (i < 0) continue;
    bits += i.toString(2).padStart(5, '0');
  }
  const b: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) b.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(b);
}
function totp(secret: string): string {
  const key = b32(secret);
  const c = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(0, 0);
  buf.writeUInt32BE(c, 4);
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return ((h.readUInt32BE(o) & 2147483647) % 1e6).toString().padStart(6, '0');
}
async function staffLogin(page: Page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}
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
async function gotoSettings(page: Page, route = '/settings') {
  await page.goto(BASE + route);
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 15000 });
}
function docOverflow(page: Page) {
  return page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
}
async function box(loc: import('@playwright/test').Locator) {
  return loc.evaluate((n) => {
    const r = (n as HTMLElement).getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), l: Math.round(r.left), t: Math.round(r.top), b: Math.round(r.bottom) };
  });
}

test.describe('global settings hub (/settings) — mobile', () => {
  for (const w of WIDTHS) {
    test(`hub ${w}px — sections, stacking, no overflow, hub touch rows, errors`, async ({ browser }) => {
      test.setTimeout(120000);
      const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await staffLogin(page);
      await gotoSettings(page, '/settings');
      // All hub sections render (STAFF view: no promotion card).
      for (const h of ['Account', 'Appearance', 'Security', 'Notification delivery', 'Data & Records', 'System']) {
        await expect(page.locator('main h2:visible', { hasText: h }).first(), `hub card ${h} at ${w}`).toBeVisible();
      }
      // Open Account Settings link present + reachable.
      await expect(page.locator(HUB_OPEN_ACCOUNT).first(), 'Open Account Settings visible').toBeVisible();
      expect(await docOverflow(page), `document overflow at ${w}`).toBeLessThanOrEqual(1);
      const inner = await page.locator('main *').evaluateAll((els) =>
        els.length === 0 ? 0 : Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth)));
      expect(inner, `inner overflow at ${w}`).toBeLessThanOrEqual(1);
      // Mobile stacking: hub grids are single column below lg.
      const cols = await page.evaluate(() => {
        const g = document.querySelector('main div.grid');
        return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : -1;
      });
      expect(cols, `hub grid single column at ${w}`).toBe(1);
      // Settings-owned hub rows ARE whole-row links: each must clear 44px height.
      // (Live probe pre-fix: rows measured 62–94px tall — PASS; this locks it in.)
      const rows = page.locator('main div.divide-y a:visible');
      const n = await rows.count();
      expect(n, `hub rows at ${w}`).toBeGreaterThanOrEqual(4);
      for (let i = 0; i < n; i++) {
        const b = await box(rows.nth(i));
        expect(b.h, `hub row ${i} height ≥ 44 at ${w}`).toBeGreaterThanOrEqual(TOUCH);
      }
      // Open Account Settings stays a compact inline CTA (shared sm Button);
      // assert visibility/containment only, never the touch bar.
      const cta = await box(page.locator(HUB_OPEN_ACCOUNT).first());
      expect(cta.l, 'CTA inside viewport').toBeGreaterThanOrEqual(-1);
      expect(cta.l + cta.w, 'CTA inside viewport right').toBeLessThanOrEqual(w + 1);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      if (w === 320 || w === 390) await page.screenshot({ path: path.join(SHOTS, `settings-hub-${w}.png`), fullPage: true });
      await ctx.close();
    });
  }

  test('hub long-content — unbroken token + long admin names wrap without overflow', async ({ browser }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await staffLogin(page);
    await gotoSettings(page, '/settings');
    // Synthetic worst case: inject an 80-char unbroken token into a hub row title
    // via DOM only (no persistence). The row text container must not push the page.
    await page.locator('main div.divide-y a:visible').first().evaluate((n, tok) => {
      const s = n.querySelector('span.min-w-0 span.block');
      if (s) s.textContent = tok;
    }, TOKEN_80);
    expect(await docOverflow(page), 'token doc overflow').toBeLessThanOrEqual(1);
    const over = await page.locator('main div.divide-y a:visible').first().evaluate((n) => n.scrollWidth - n.clientWidth);
    expect(over, 'row contains unbroken token (wraps or clips inside)').toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, 'settings-hub-long-token-320.png'), fullPage: true });
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });
});

test.describe('account workspace (/account) — mobile sections', () => {
  test('workspace touch targets — Edit/Cancel/Save clear 44px on mobile (post-fix)', async ({ browser }) => {
    test.setTimeout(120000);
    for (const w of [320, 390, 440]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await staffLogin(page);
      await gotoSettings(page, '/account');
      // The profile card streams after h1 — scope to the card with a stable
      // accessible-name selector (Edit Profile title) and poll the geometry so
      // a React re-render between the visibility check and the measure cannot
      // hand back a detached 0x0 node (flaked once at 320 in a 17-test run).
      const editBtn = page.getByRole('button', { name: 'Edit', exact: true }).first();
      await expect(editBtn, `Edit visible at ${w}`).toBeVisible();
      await expect.poll(async () => (await box(editBtn)).h, `Edit height at ${w}`).toBeGreaterThanOrEqual(TOUCH);
      await editBtn.click();
      await page.locator('#account-name:visible').waitFor({ timeout: 8000 });
      const save = await box(page.locator('main button:visible', { hasText: 'Save changes' }).first());
      const cancel = await box(page.locator('main button:visible', { hasText: 'Cancel' }).first());
      expect(save.h, `Save height at ${w}`).toBeGreaterThanOrEqual(TOUCH);
      expect(cancel.h, `Cancel height at ${w}`).toBeGreaterThanOrEqual(TOUCH);
      await page.locator('main button:visible', { hasText: 'Cancel' }).first().click();
      await page.waitForTimeout(300);
      const switcher = await box(page.locator('main button:visible', { hasText: 'Account' }).first());
      expect(switcher.h, `mobile switcher height at ${w}`).toBeGreaterThanOrEqual(TOUCH);
      await ctx.close();
    }
  });
  test('workspace forms — profile edit validation contained, actions reachable', async ({ browser }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await staffLogin(page);
    await gotoSettings(page, '/account');
    await page.locator('main button:visible', { hasText: 'Edit' }).first().click();
    await page.locator('#account-name:visible').waitFor({ timeout: 8000 });
    await page.locator('#account-name:visible').fill('');
    await page.locator('main button:visible', { hasText: 'Save changes' }).first().click();
    await page.waitForTimeout(500);
    // Client validation renders as an inline field error (no role=alert here).
    const alert = page.locator('main p.text-danger:visible').first();
    await expect(alert, 'validation message visible').toBeVisible();
    await expect(alert, 'name-required message').toContainText('Name is required');
    const ab = await box(alert);
    expect(ab.l, 'validation left').toBeGreaterThanOrEqual(-1);
    expect(ab.l + ab.w, 'validation right').toBeLessThanOrEqual(390 + 1);
    await page.locator('#account-name:visible').fill('Probe Name');
    await page.locator('#account-name:visible').focus();
    await page.waitForTimeout(500);
    await expect(page.locator('main button:visible', { hasText: 'Save changes' }).first(), 'Save reachable').toBeVisible();
    await expect(page.locator('main button:visible', { hasText: 'Cancel' }).first(), 'Cancel reachable').toBeVisible();
    await page.locator('main button:visible', { hasText: 'Cancel' }).first().click();
    await page.waitForTimeout(400);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });
});
test.describe('preferences + notifications — dropdown, toggles, errors', () => {
  test('timezone dropdown — contained, scrolls internally, select/Escape/outside-click', async ({ browser }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await staffLogin(page);
    await gotoSettings(page, '/account?section=preferences');
    // Stable role/name anchor (the trigger is a combobox labelled "Timezone"):
    // re-resolve after every close because the section re-renders on mount and
    // each select re-creates the trigger node (a stored handle goes stale).
    const tzTrigger = () => page.getByRole('combobox', { name: 'Timezone' }).first();
    await expect(tzTrigger(), 'timezone trigger visible').toBeVisible();
    await tzTrigger().click();
    const lb = page.locator('[role="listbox"]:visible');
    await expect(lb.first(), 'listbox opens').toBeVisible();
    const lbox = await box(lb.first());
    expect(lbox.l, 'listbox left').toBeGreaterThanOrEqual(-1);
    expect(lbox.l + lbox.w, 'listbox right').toBeLessThanOrEqual(320 + 1);
    expect(lbox.t, 'listbox top').toBeGreaterThanOrEqual(-1);
    expect(lbox.b, 'listbox bottom inside viewport').toBeLessThanOrEqual(844 + 1);
    const internal = await lb.first().evaluate((n) => n.scrollHeight - n.clientHeight);
    expect(internal, 'long list scrolls internally').toBeGreaterThan(0);
    // Options carry min-h-[44px]; sub-pixel rounding in getBoundingClientRect
    // can report 43px for a CSS-44px row, so allow 1px of rounding slack.
    const opt = await box(page.locator('[role="listbox"] [role="option"]:visible').first());
    expect(opt.h, 'option row touch height (≈44px)').toBeGreaterThanOrEqual(TOUCH - 1);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    expect(await page.locator('[role="listbox"]:visible').count(), 'Escape closes').toBe(0);
    await tzTrigger().click();
    await expect(lb.first(), 'listbox reopens').toBeVisible();
    await page.mouse.click(310, 100);
    await page.waitForTimeout(300);
    expect(await page.locator('[role="listbox"]:visible').count(), 'outside click closes').toBe(0);
    await tzTrigger().click();
    await expect(lb.first(), 'listbox reopens for select').toBeVisible();
    await page.locator('[role="listbox"] [role="option"]:visible', { hasText: 'Dhaka' }).first().click();
    await page.waitForTimeout(600);
    // Restore the default so no preference mutation persists.
    await tzTrigger().click();
    await page.locator('[role="listbox"] [role="option"]:visible', { hasText: 'System default' }).first().click();
    await page.waitForTimeout(600);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await page.screenshot({ path: path.join(SHOTS, 'prefs-timezone-320.png'), fullPage: true });
    await ctx.close();
  });
  test('all widths — workspace sections render, no doc overflow, inputs fit', async ({ browser }) => {
    test.setTimeout(240000);
    for (const w of WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await staffLogin(page);
      for (const s of ['/account', '/account?section=security', '/account?section=preferences', '/account?section=activity', '/settings/notifications']) {
        await gotoSettings(page, s);
        expect(await docOverflow(page), `doc overflow ${s} at ${w}`).toBeLessThanOrEqual(1);
        const inputs = page.locator('main input:visible, main textarea:visible');
        for (let i = 0; i < (await inputs.count()); i++) {
          const b = await box(inputs.nth(i));
          expect(b.l + b.w, `${s} input ${i} right at ${w}`).toBeLessThanOrEqual(w + 1);
        }
      }
      await ctx.close();
    }
  });
});
test.describe('admin settings — promote dialog + team section', () => {
  test('promote dialog at 320/390 — contained, footer reachable, Escape/outside/Cancel, no mutation', async ({ browser }) => {
    test.setTimeout(180000);
    for (const w of [320, 390]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoSettings(page, '/settings');
      await expect(page.locator('main h2:visible', { hasText: 'User promotion' }).first(), 'promotion card visible').toBeVisible();
      await page.locator('main button:visible', { hasText: 'Promote to ADMIN' }).first().click();
      const dlg = page.locator('[role="dialog"]', { hasText: 'Promote' }).first();
      await expect(dlg, `promote dialog visible at ${w}`).toBeVisible();
      const d = await box(dlg);
      expect(d.l, 'dialog left').toBeGreaterThanOrEqual(-1);
      expect(d.l + d.w, 'dialog right').toBeLessThanOrEqual(w + 1);
      const cancel = page.locator('[role="dialog"] button', { hasText: 'Cancel' }).first();
      const confirm = page.locator('[role="dialog"] button', { hasText: 'Promote to ADMIN' }).last();
      await expect(cancel, 'Cancel visible').toBeVisible();
      await expect(confirm, 'Confirm visible').toBeVisible();
      const cb = await box(cancel);
      expect(cb.b, 'Cancel footer above viewport bottom').toBeLessThanOrEqual(844 + 1);
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'promote-dialog-320.png') });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      expect(await page.locator('[role="dialog"]', { hasText: 'Promote' }).count(), 'Escape closes').toBe(0);
      await page.locator('main button:visible', { hasText: 'Promote to ADMIN' }).first().click();
      await expect(dlg, 'dialog reopens').toBeVisible();
      await page.mouse.click(5, 5);
      await page.waitForTimeout(500);
      expect(await page.locator('[role="dialog"]', { hasText: 'Promote' }).count(), 'outside click closes').toBe(0);
      await page.locator('main button:visible', { hasText: 'Promote to ADMIN' }).first().click();
      await expect(dlg, 'dialog reopens for Cancel').toBeVisible();
      await cancel.click();
      await page.waitForTimeout(400);
      expect(await page.locator('[role="dialog"]', { hasText: 'Promote' }).count(), 'Cancel closes, no mutation').toBe(0);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    }
  });
  test('team section at 320 — invite controls contained, no doc overflow', async ({ browser }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await adminLogin(page);
    await gotoSettings(page, '/account?section=team');
    await expect(page.locator('main h1').first(), 'team h1').toBeVisible();
    expect(await docOverflow(page), 'team doc overflow').toBeLessThanOrEqual(1);
    await expect(page.locator('main button:visible', { hasText: 'Generate invitation link' }).first(), 'generate visible').toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, 'team-320.png'), fullPage: true });
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });
});
test.describe('desktop regression — 1280px layout preserved', () => {
  test('hub + workspace at 1280 — grids, cards, geometry intact, no overflow', async ({ browser }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await staffLogin(page);
    await gotoSettings(page, '/settings');
    for (const h of ['Account', 'Appearance', 'Security', 'Notification delivery', 'Data & Records', 'System']) {
      await expect(page.locator('main h2:visible', { hasText: h }).first(), `desktop card ${h}`).toBeVisible();
    }
    const cols = await page.evaluate(() => {
      const g = document.querySelector('main div.grid');
      return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : -1;
    });
    expect(cols, 'desktop hub two-column grid').toBe(2);
    expect(await docOverflow(page), 'desktop overflow').toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, 'settings-hub-1280.png'), fullPage: true });
    await gotoSettings(page, '/account?section=preferences');
    await expect(page.locator('main h1').first(), 'desktop prefs h1').toBeVisible();
    expect(await docOverflow(page), 'desktop prefs overflow').toBeLessThanOrEqual(1);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });
});
