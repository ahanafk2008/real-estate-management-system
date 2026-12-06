import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'trash-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix (all < sm, so the mobile card list owns them).
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile touch bar. Trash-owned controls are held to 44px at phone
// widths; the shared primitives (Button h-8/h-9, Input h-9, SearchBar h-9,
// the ConfirmDialog footer pair) are measured for visibility/containment only,
// exactly as the sibling Activity / Audit Logs / Settlements suites do.
// Remediated in this audit (live probe pre-fix at 320/390/440):
//   Apply            64x32  -> min-h-11 sm:min-h-0
//   Clear filters    64x16  -> inline-flex min-h-11 sm:min-h-0
//   card action cluster
//     (visible sm..lg) 101/75/145x32 -> min-h-11 lg:min-h-0
//   Details dialog Close 62x32 -> min-h-11 sm:min-h-0
const TOUCH = 44;
// Representative unbroken token: the same 80-char class the Activity / Audit
// Logs / Settlements audits used to prove hidden inner overflow (user-typed
// notes, addresses and underscore-joined codes have no break opportunity).
const TOKEN_80 = 'X'.repeat(80);

// Global /trash rendering model: a server GET-filter page (TrashFilters +
// a card list below lg / a desktop table at lg+) whose rows are TrashRowActions
// (kebab menu below sm, inline cluster from sm up). Selectors are scoped with
// the CSS-escaped breakpoint class and :visible so the hidden desktop twin can
// never satisfy a mobile assertion. The type popup and the kebab menu are both
// portalled to <body>, so those two are matched document-wide.
const CARD_LIST = 'main ul.lg\\:hidden';
const CARDS = 'main ul.lg\\:hidden > li:visible';
const TABLE = 'main table:visible';
const TABLE_ROWS = 'main table tbody tr:visible';
const TYPE_TRIGGER = 'main form button[aria-haspopup="listbox"]';
const LISTBOX = '[role="listbox"]:visible';
const LIST_OPTIONS = '[role="listbox"] button[role="option"]:visible';
const SEARCH_INPUT = 'main form input#q';
const APPLY = 'main form button[type="submit"]';
const CLEAR = 'main form a[href="/trash"]';
const KEBAB = 'main ul.lg\\:hidden > li button[aria-label="Actions"]:visible';
const CLUSTER = 'main ul.lg\\:hidden > li div.sm\\:flex > button:visible';
const MENU = '[role="menu"]:visible';
const MENU_ITEMS = '[role="menu"]:visible button[role="menuitem"]:visible';
const DIALOG = '[role="dialog"]:visible';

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

// /trash requires ADMIN (requireAdmin) — MFA login like the Audit Logs audit.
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

/**
 * The list is streamed inside <Suspense>, so the heading lands before the rows
 * (or the empty/error copy) do. Waiting for one of those removes the race the
 * first full run exposed at 375/390px.
 */
async function waitForList(page: Page) {
  await page.waitForFunction(
    () => {
      const main = document.querySelector('main');
      if (!main) return false;
      if (main.querySelector('table')) return true;
      if (main.querySelector('ul > li')) return true;
      return /Trash is empty|No matching records|Could not load trash/.test(main.textContent || '');
    },
    null,
    { timeout: 30000 }
  );
}

async function gotoTrash(page: Page, qs = '') {
  await page.goto(`${BASE}/trash${qs}`);
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('main h1')).toContainText('Trash', { timeout: 15000 });
  await waitForList(page);
}


function docOverflow(page: Page) {
  return page.evaluate(
    () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
  );
}

/** Worst hidden inner overflow (scrollWidth − clientWidth) inside a scope. */
async function innerOverflow(page: Page, scope = 'main *') {
  return page.locator(scope).evaluateAll((els) =>
    els.length
      ? Math.max(
          0,
          ...els.map((el) => (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth)
        )
      : 0
  );
}

async function touchBox(el: Locator) {
  return el.evaluate((node) => {
    const r = (node as HTMLElement).getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
}

/** True when the element's box is fully inside the viewport (1px tolerance). */
async function inViewport(el: Locator) {
  return el.evaluate((node) => {
    const r = (node as HTMLElement).getBoundingClientRect();
    return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1;
  });
}

/**
 * D3 long-content probe (DOM instrumentation, restored afterwards).
 * Injects an 80-char unbroken token into every value slot inside `rootSel` and
 * returns the worst inner overflow the injection produced (scrollWidth −
 * clientWidth anywhere in the subtree) plus the worst right edge — a token that
 * cannot wrap pushes its (flex/block) box past the container, which is exactly
 * what the pre-fix Details dialog did at every phone width.
 * `mustInclude` optionally picks the dialog/root by a substring of its text.
 */
async function longSlotProbe(page: Page, rootSel: string, token: string, mustInclude?: string) {
  return page.evaluate(
    ([sel, tok, needle]) => {
      const roots = [...document.querySelectorAll(sel as string)] as HTMLElement[];
      const root = needle ? roots.find((r) => (r.textContent ?? '').includes(needle as string)) : roots[0];
      if (!root) return { ok: false as const, why: 'no root' };
      const vw = window.innerWidth;
      const slots = [...root.querySelectorAll('dd, p.break-words, p.font-medium')] as HTMLElement[];
      if (slots.length === 0) return { ok: false as const, why: 'no value slots' };
      const orig = slots.map((n) => n.textContent);
      let maxInner = 0;
      let maxSel = '';
      let maxRight = 0;
      slots.forEach((node, i) => {
        node.textContent = tok as string;
        void root.offsetHeight;
        const r = node.getBoundingClientRect();
        for (const el of root.querySelectorAll('*')) {
          const o = (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth;
          if (o > maxInner) {
            maxInner = o;
            maxSel = `${(el as HTMLElement).tagName}.${String((el as HTMLElement).className).slice(0, 70)} (slot ${i})`;
          }
        }
        maxRight = Math.max(maxRight, r.right);
        node.textContent = orig[i];
      });
      void root.offsetHeight;
      const docOver = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
      return { ok: true as const, slots: slots.length, maxInner, maxSel, maxRight: Math.round(maxRight), vw, docOver };
    },
    [rootSel, token, mustInclude ?? null] as [string, string, string | null]
  );
}

test.describe('global trash mobile', () => {
  for (const width of WIDTHS) {
    test(`mobile ${width}px — cards readable, filters usable, no overflow, wrapping, tap targets, errors`, async ({ browser }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoTrash(page);

      // --- Rendering model: heading + mobile cards; the desktop table stays
      // hidden below lg (assertions are :visible-scoped so the hidden twin can
      // never satisfy them).
      const cards = page.locator(CARDS);
      expect(await cards.count(), 'mobile card list must render entries').toBeGreaterThanOrEqual(1);
      await expect(page.locator(TABLE), 'desktop table hidden on mobile').toBeHidden();
      const first = cards.first();
      await expect(first.getByText('Deleted at', { exact: true }), 'Deleted at label visible').toBeVisible();
      await expect(first.getByText('Deleted by', { exact: true }), 'Deleted by label visible').toBeVisible();
      await expect(first.getByText('Purges after', { exact: true }), 'Purges after label visible').toBeVisible();
      await expect(first.locator('button[aria-label="Actions"]'), 'card kebab visible').toBeVisible();

      // --- D1/D2: no document overflow and no hidden inner overflow anywhere
      // inside <main> (an inner horizontal scroller can hide content while the
      // document itself stays width-correct).
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'no inaccessible inner overflow').toBeLessThanOrEqual(1);

      // --- Filters: every required control present, Clear hidden until filtered.
      await expect(page.locator(TYPE_TRIGGER), 'type trigger visible').toBeVisible();
      await expect(page.locator(SEARCH_INPUT), 'search input visible').toBeVisible();
      await expect(page.locator(APPLY), 'Apply visible').toBeVisible();
      expect(await page.locator(CLEAR).count(), 'Clear filters hidden until filtered').toBe(0);

      // --- D4 touch bar (Trash-owned controls only — see header).
      const triggerBox = await touchBox(page.locator(TYPE_TRIGGER));
      expect(triggerBox.h, 'type trigger height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(triggerBox.w, 'type trigger width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const applyBox = await touchBox(page.locator(APPLY));
      expect(applyBox.h, 'Apply height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(applyBox.w, 'Apply width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const kebabCount = await page.locator(KEBAB).count();
      expect(kebabCount, 'every card exposes a kebab').toBe(await cards.count());
      for (let i = 0; i < kebabCount; i++) {
        const b = await touchBox(page.locator(KEBAB).nth(i));
        expect(b.h, `kebab ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(b.w, `kebab ${i} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      // Shared primitive: measured for containment only (h-9 by construction
      // across ten list pages — deliberately untouched).
      const searchBox = await touchBox(page.locator(SEARCH_INPUT));
      expect(searchBox.w, 'search spans its column').toBeGreaterThan(150);
      const searchRect = await page.locator(SEARCH_INPUT).boundingBox();
      expect(searchRect!.x + searchRect!.width, 'search stays inside viewport').toBeLessThanOrEqual(width + 1);

      // --- D3 long-content probe on the card: an 80-char unbroken token in
      // every value slot (title, Deleted at, Deleted by, Purges after) must wrap
      // instead of being clipped by the list's overflow-hidden boundary.
      const cardProbe = await longSlotProbe(page, `${CARD_LIST} > li`, TOKEN_80);
      expect(cardProbe.ok, 'card exposes probe slots').toBe(true);
      if (cardProbe.ok) {
        expect(cardProbe.slots, 'card probes real value slots').toBeGreaterThanOrEqual(3);
        expect(cardProbe.docOver, 'no document overflow while probing long values').toBeLessThanOrEqual(1);
        expect(cardProbe.maxInner, `long card values must not overflow (worst: ${cardProbe.maxSel})`).toBeLessThanOrEqual(1);
        expect(cardProbe.maxRight, 'long card values stay inside the viewport').toBeLessThanOrEqual(width + 1);
      }

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      if (width === 320 || width === 390 || width === 440) {
        await page.screenshot({ path: path.join(SHOTS, `trash-list-${width}.png`), fullPage: true });
      }
      await ctx.close();
    });
  }

  for (const width of [320, 390]) {
    test(`mobile ${width}px — filters submit, empty state clean, Clear filters resets`, async ({ browser }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({ viewport: { width, height: MOBILE_H }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoTrash(page);

      // --- Type filter: Meridian listbox opens contained, offers all six
      // entities at ≥44px, marks the current value, and Esc dismisses it.
      const trigger = page.locator(TYPE_TRIGGER);
      const listbox = page.locator(LISTBOX);
      await trigger.click();
      await expect(listbox, 'type listbox opens').toBeVisible();
      expect(await inViewport(listbox), 'type listbox stays inside the viewport').toBe(true);
      const options = page.locator(LIST_OPTIONS);
      expect(await options.count(), 'all six entity filters offered').toBe(6);
      for (let i = 0; i < await options.count(); i++) {
        const b = await touchBox(options.nth(i));
        expect(b.h, `type option ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      await expect(options.first(), 'current value marked').toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('Escape');
      await expect(listbox, 'Esc closes the type listbox').toBeHidden();

      // --- Selecting an option writes the same GET field the replaced native
      // select did and submits (done here because it navigates).
      await trigger.click();
      await expect(listbox).toBeVisible();
      await listbox.getByRole('option', { name: 'Customer', exact: true }).click();
      await page.waitForURL(/type=customers/, { timeout: 30000 });
      await waitForList(page);
      await expect(trigger, 'trigger shows the applied value').toContainText('Customer');
      const filteredCards = page.locator(CARDS);
      expect(await filteredCards.count(), 'filtered list still renders').toBeGreaterThanOrEqual(1);
      await expect(filteredCards.first().getByText('Customer', { exact: true }), 'only customers listed').toBeVisible();
      expect(await page.locator(CLEAR).count(), 'Clear filters appears once filtered').toBe(1);
      expect(await docOverflow(page), 'filtered overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'filtered inner overflow').toBeLessThanOrEqual(1);

      // --- Filtered-empty state: the copy stays on-message and the filter bar
      // (including the 44px Clear target) stays fully usable.
      await gotoTrash(page, '?q=zzz-no-such-trash-record');
      await expect(page.getByText('No matching records', { exact: true }), 'filtered-empty copy').toBeVisible();
      await expect(page.getByText('Try adjusting your filters.', { exact: true }), 'filtered-empty hint').toBeVisible();
      expect(await page.locator(CARDS).count(), 'no cards in the filtered-empty state').toBe(0);
      await expect(page.locator(TYPE_TRIGGER), 'filters usable from the empty state').toBeVisible();
      await expect(page.locator(APPLY), 'Apply usable from the empty state').toBeVisible();
      const clear = page.locator(CLEAR);
      await expect(clear, 'Clear filters offered').toBeVisible();
      const clearBox = await touchBox(clear);
      expect(clearBox.h, 'Clear filters height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(clearBox.w, 'Clear filters width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(await inViewport(clear), 'Clear filters contained').toBe(true);
      expect(await docOverflow(page), 'empty-state overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'empty-state inner overflow').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);

      // --- Clear filters returns to the unfiltered list (done last).
      await clear.click();
      await page.waitForURL((url) => url.pathname === '/trash' && !url.search, { timeout: 30000 });
      await waitForList(page);
      expect(await page.locator(CARDS).count(), 'unfiltered list restored').toBeGreaterThanOrEqual(1);
      expect(await page.locator(CLEAR).count(), 'Clear filters hidden again').toBe(0);
      await ctx.close();
    });
  }

  for (const width of [320, 390]) {
    test(`mobile ${width}px — kebab menu and dialogs contained, long values wrap`, async ({ browser }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({ viewport: { width, height: MOBILE_H }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoTrash(page);
      const cardsBefore = await page.locator(CARDS).count();

      // --- D5 kebab menu: portalled, anchored to the trigger's right edge,
      // contained, three ≥44px items, dismissable by Esc and outside click.
      const kebab = page.locator(KEBAB).first();
      const menu = page.locator(MENU);
      await kebab.scrollIntoViewIfNeeded();
      await kebab.click();
      await expect(menu, 'action menu opens').toBeVisible();
      expect(await page.locator(MENU).count(), 'only the opened card menu is mounted').toBe(1);
      expect(await inViewport(menu), 'menu stays inside the viewport').toBe(true);
      const menuBox = await menu.boundingBox();
      const trigBox = await kebab.boundingBox();
      expect(trigBox, 'kebab measurable').not.toBeNull();
      expect(
        Math.abs(menuBox!.x + menuBox!.width - (trigBox!.x + trigBox!.width)),
        'menu anchored to the trigger edge'
      ).toBeLessThanOrEqual(2);
      const items = page.locator(MENU_ITEMS);
      expect(await items.count(), 'three row actions offered').toBe(3);
      for (let i = 0; i < 3; i++) {
        const b = await touchBox(items.nth(i));
        expect(b.h, `menu item ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      if (width === 320) await page.screenshot({ path: path.join(SHOTS, 'trash-menu-320.png') });
      await page.keyboard.press('Escape');
      await expect(menu, 'Esc closes the action menu').toBeHidden();
      await kebab.click();
      await expect(menu, 'menu reopens').toBeVisible();
      await page.locator('main h1').click();
      await expect(menu, 'outside click closes the action menu').toBeHidden();

      // --- Details dialog: read-only view, contained, 44px Close, and every
      // value slot must wrap an 80-char unbroken token (pre-fix the flex value
      // boxes pushed the panel 348-494px wide and were unreachable).
      await kebab.click();
      await expect(menu).toBeVisible();
      await page.getByRole('menuitem', { name: 'View details', exact: true }).click();
      const details = page.locator(DIALOG).filter({ hasText: 'Restored record data' });
      await expect(details, 'Details dialog opens').toBeVisible();
      expect(await inViewport(details), 'Details dialog contained').toBe(true);
      const closeBox = await touchBox(details.locator('div[class*=\"border-t\"] button:has-text(\"Close\")'));
      expect(closeBox.h, 'dialog footer Close height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const xBox = await touchBox(details.locator('button[aria-label="Close"]'));
      expect(xBox.h, 'dialog header close height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(xBox.w, 'dialog header close width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const dialogProbe = await longSlotProbe(page, '[role=\"dialog\"]', TOKEN_80, 'Restored record data');
      expect(dialogProbe.ok, 'dialog exposes probe slots').toBe(true);
      if (dialogProbe.ok) {
        expect(dialogProbe.slots, 'dialog probes real value slots').toBeGreaterThanOrEqual(5);
        expect(dialogProbe.docOver, 'no document overflow while probing the dialog').toBeLessThanOrEqual(1);
        expect(
          dialogProbe.maxInner,
          `long dialog values must wrap, not overflow (worst: ${dialogProbe.maxSel})`
        ).toBeLessThanOrEqual(1);
        expect(dialogProbe.maxRight, 'long dialog values stay inside the viewport').toBeLessThanOrEqual(width + 1);
      }
      if (width === 390) await page.screenshot({ path: path.join(SHOTS, 'trash-details-390.png') });
      await page.keyboard.press('Escape');
      await expect(details, 'Esc closes the Details dialog').toBeHidden();

      // --- Restore / Permanently delete confirmations: contained, correct copy,
      // cancellable. The confirm buttons are NEVER tapped (audit-only run).
      await kebab.click();
      await expect(menu).toBeVisible();
      await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
      const restore = page.locator(DIALOG).filter({ hasText: 'Restore this record?' });
      await expect(restore, 'restore confirmation opens').toBeVisible();
      expect(await inViewport(restore), 'restore dialog contained').toBe(true);
      await expect(restore.getByText('leave the Trash', { exact: false }), 'restore copy').toBeVisible();
      await restore.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(restore, 'Cancel closes the restore dialog without acting').toBeHidden();

      await kebab.click();
      await expect(menu).toBeVisible();
      await page.getByRole('menuitem', { name: 'Permanently delete', exact: true }).click();
      const purge = page.locator(DIALOG).filter({ hasText: 'Permanently delete this record?' });
      await expect(purge, 'purge confirmation opens').toBeVisible();
      expect(await inViewport(purge), 'purge dialog contained').toBe(true);
      await expect(purge.getByText('This action cannot be undone.', { exact: true }), 'purge warning').toBeVisible();
      const danger = purge.getByRole('button', { name: 'Permanently delete', exact: true });
      await expect(danger, 'danger confirm offered').toBeVisible();
      expect(await inViewport(danger), 'danger confirm contained').toBe(true);
      await page.keyboard.press('Escape');
      await expect(purge, 'Esc closes the purge dialog without acting').toBeHidden();

      // Nothing was restored or purged: same rows, same URL, 0 errors.
      expect(await page.locator(CARDS).count(), 'no record left the Trash').toBe(cardsBefore);
      expect(new URL(page.url()).pathname, 'still on the trash list').toBe('/trash');
      expect(await docOverflow(page), 'page overflow after dialogs').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'inner overflow after dialogs').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  test('tablet 768px and desktop 1280px — representations and density parity preserved', async ({ browser }) => {
    test.setTimeout(240000);
    const CARD_CLUSTER = 'main ul.lg\\:hidden > li div.sm\\:flex > button:visible';
    const TABLE_CLUSTER = 'main table tbody tr div.sm\\:flex > button:visible';

    // Tablet 768: still the mobile card list (lg = 1024). The kebab is
    // `sm:hidden`, so the inline cluster IS the action surface there and it
    // clears the 44px bar; zero overflow.
    {
      const ctx = await browser.newContext({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoTrash(page);
      expect(await page.locator(CARDS).count(), 'cards at 768').toBeGreaterThanOrEqual(1);
      expect(await page.locator(TABLE).count(), 'no table at 768').toBe(0);
      expect(await page.locator(KEBAB).count(), 'kebab hidden from sm up').toBe(0);
      const cluster = page.locator(CARD_CLUSTER);
      const n = await cluster.count();
      expect(n, 'card action cluster at 768').toBeGreaterThanOrEqual(3);
      for (let i = 0; i < n; i++) {
        const b = await touchBox(cluster.nth(i));
        expect(b.h, `card action ${i} height ≥ 44 at 768`).toBeGreaterThanOrEqual(TOUCH);
      }
      await expect(page.locator(TYPE_TRIGGER), 'filters usable at 768').toBeVisible();
      expect(await docOverflow(page), 'tablet overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'tablet inner overflow').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors 768').toEqual([]);
      expect(perrs, 'page errors 768').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'trash-list-768.png'), fullPage: true });
      await ctx.close();
    }

    // Desktop 1280: the table representation returns, the card list is hidden,
    // and the pre-audit desktop density is unchanged (type trigger 42, Apply
    // 32, inline Clear link inline-height, row actions 32).
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoTrash(page);
      await expect(page.locator(TABLE), 'desktop table visible at 1280').toBeVisible();
      expect(await page.locator(CARDS).count(), 'cards hidden at 1280').toBe(0);
      expect(await page.locator(TABLE_ROWS).count(), 'desktop rows render').toBeGreaterThanOrEqual(1);
      for (const label of ['Record', 'Deleted at', 'Deleted by', 'Purges after']) {
        await expect(
          page.locator('main table thead th').filter({ hasText: label }).first(),
          `${label} column retained`
        ).toBeVisible();
      }
      expect(await page.locator(TABLE_CLUSTER).count(), 'desktop row actions present').toBeGreaterThanOrEqual(3);
      expect((await touchBox(page.locator(TABLE_CLUSTER).first())).h, 'desktop row action keeps h-8').toBe(32);
      expect((await touchBox(page.locator(TYPE_TRIGGER))).h, 'desktop type trigger keeps 42').toBe(42);
      expect(await docOverflow(page), 'desktop overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'desktop inner overflow').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors 1280').toEqual([]);
      expect(perrs, 'page errors 1280').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'trash-list-1280.png'), fullPage: true });

      // Filtered desktop geometry: the mobile lifts are inert from sm up.
      await gotoTrash(page, '?q=zzz-no-such-trash-record');
      expect((await touchBox(page.locator(APPLY))).h, 'desktop Apply keeps h-8').toBe(32);
      expect((await touchBox(page.locator(CLEAR))).h, 'desktop Clear link keeps its inline height').toBeLessThanOrEqual(18);
      expect(await docOverflow(page), 'desktop filtered overflow').toBeLessThanOrEqual(1);
      await ctx.close();
    }
  });
});
