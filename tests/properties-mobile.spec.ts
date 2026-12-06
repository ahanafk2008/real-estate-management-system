import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'properties-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix (mobile widths own the card representations).
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;

// Meridian mobile touch bar (44px), applied to Properties-owned actionable
// controls only — exactly as the Customers audit scoped it. Live pre-fix probes
// (320/390, ADMIN):
//   New Property CTA            110x32 -> min-h-11 sm:min-h-0
//   list title links             23x18 -> inline-flex min-h-[44px] (settlements pattern)
//   list Open links              81x36 -> min-h-[44px]
//   detail Edit                  53x32 -> min-h-11 sm:min-h-0 (customer-edit-button pattern)
//   detail Remove (danger text)  82x32 -> buttonClassName min-h-11 sm:min-h-0
//                                        (PropertyRemoveButton wrapper only)
//   edit dialog Cancel/Save      70/58x36 -> min-h-11 sm:min-h-0 (customer-edit pattern)
//   create Cancel/Create         70/123x36 -> min-h-11 sm:min-h-0 (CustomerForm pattern)
//   MeridianSelect trigger/rows  44px already (h-11 / min-h-[44px]) — asserted, not changed
// Shared primitives are deliberately NOT held to the bar (measured for
// visibility/containment only, per the sibling suites): SearchBar input h-9,
// Pagination links, PageHeader Back link, the shared Button sizes at >=sm,
// StatusPill, Money, the ConfirmDialog footer pair, the PdfSheet trigger +
// footer (their own suites own them), and the shared ActivityTimeline links.
// Filter chips (32px) and the Grid/List segmented toggle (28px) keep the
// deliberate Batch 4F cross-module min-h-7 sizing shared with BMRs/financial
// pages — enlarging Properties alone would create inconsistency, so they are
// asserted for fit/state (D8), not for 44px.
const TOUCH = 44;

// Representative unbroken token: the 80-char class every sibling audit used to
// prove hidden inner overflow.
const TOKEN_80 = 'X'.repeat(80);
const LONG_PROJECT_SPACED =
  'Green Valley Residency Extension Block Seven Riverside Enclave Garden City Purbachal Dhaka Bangladesh '.repeat(2).trim();
const LONG_OWNER_SPACED =
  'Mohammad Abdul Karim Hossain Talukdar Chowdhury Biswas Ahmed '.repeat(4).trim();
const LONG_NOTES =
  'Corner facing plot beside the lake road with mature trees on the east boundary and a shared walkway. '.repeat(3).trim();
const NO_MATCH_QUERY = 'zzz-no-such-property-anywhere';

/**
 * Fixtures (resolved from the live canonical seed — read-only):
 *  - BOOKED property 00000000-0000-0000-0000-000000000300 ("Plot 101") has an
 *    ACTIVE BMR link, ownership history rows and activity, so the detail
 *    parity/long-content probes and the Edit dialog all render; it is BOOKED
 *    so no Remove control exists (probe4 verified).
 *  - The AVAILABLE detail fixture is resolved live from ?status=AVAILABLE
 *    (first grid card) — it renders the ADMIN-only Remove entry point.
 */
const BOOKED_ID = '00000000-0000-0000-0000-000000000300';

/**
 * Global /properties rendering model (live-probed): a server GET page with two
 * representations sharing one filter toolbar —
 *  - grid (default): auto-fill minmax(240px,1fr) PropertyCard links,
 *  - ?view=list: a desktop <table> from lg up and a card <ul> below lg.
 * Properties owns no select/listbox on the listing (the /new form owns one
 * MeridianSelect) and no action menu — the menu negative is asserted
 * explicitly, never skipped. Selectors are scoped to <main> + :visible (with
 * the CSS-escaped breakpoint class for the card list) so hidden desktop twins
 * can never satisfy a mobile assertion.
 */
const GRID = 'main div.grid:visible';
const GRID_CARDS = 'main div.grid > a:visible';
const LIST_UL = 'main ul.lg\\:hidden:visible';
const LIST_ROWS = 'main ul.lg\\:hidden > li:visible';
const TABLE = 'main table:visible';
const SEARCH_INPUT = 'main form[role="search"] input[name="q"]:visible';
const PAGINATION = 'main nav:visible';
const EDIT_DLG = '[role="dialog"]:has(h3:text-is("Edit Property")):visible';
const REMOVE_DLG = '[role="dialog"]:has(h3:text-is("Remove this property?")):visible';
const PDF_DLG = '[role="dialog"]:has(h3:text-is("Generate property PDF")):visible';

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
  const o = h[19] & 0xf;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1e6).toString().padStart(6, '0');
}

/** ADMIN (MFA) — sees New/Edit/Remove and the PDF entry point. */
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

/** STAFF (no MFA) — permission-sensitive probe: normal actions, no Remove. */
async function staffLogin(page: Page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}

/** The listing streams its cards after the heading — wait for a real state. */
async function waitForListing(page: Page) {
  await page.waitForFunction(
    () => {
      const main = document.querySelector('main');
      if (!main) return false;
      if (main.querySelector('div.grid > a')) return true;
      if (main.querySelector('ul > li')) return true;
      if (main.querySelector('table tbody tr')) return true;
      return /No properties found/.test(main.textContent || '');
    },
    null,
    { timeout: 30000 }
  );
}

async function gotoProperties(page: Page, qs = '') {
  await page.goto(`${BASE}/properties${qs}`);
  await expect(page.locator('main h1')).toContainText('Properties', { timeout: 15000 });
  await waitForListing(page);
}

function docOverflow(page: Page) {
  return page.evaluate(
    () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
  );
}

/**
 * Worst hidden inner overflow (scrollWidth − clientWidth) inside a scope.
 *
 * Overflow is only "hidden" when the user cannot reach it: elements that are
 * intentionally scrollable (overflow-x auto/scroll), single-line ellipsis
 * labels (truncate — the grid card h3 deliberately uses it while the full
 * plot number stays wrapped directly above), and form controls whose typed/
 * pasted value scrolls inside the field are all skipped. Everything else — a
 * panel, grid or dl that clips a long value — counts.
 */
async function innerOverflow(page: Page, scope = 'main *') {
  return page.locator(scope).evaluateAll((els) =>
    els.length
      ? Math.max(
          0,
          ...els.map((el) => {
            const node = el as HTMLElement;
            const tag = node.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON')
              return 0;
            const style = getComputedStyle(node);
            if (style.overflowX === 'auto' || style.overflowX === 'scroll') return 0;
            if (node.classList.contains('truncate') && node.childElementCount === 0) return 0;
            return Math.max(0, node.scrollWidth - node.clientWidth);
          })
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

/** Additional hard-failure collector shared by every test below. */
function trackErrors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200));
  });
  page.on('pageerror', (e) => pageErrors.push(String((e as Error)?.message ?? e).slice(0, 200)));
  return { consoleErrors, pageErrors };
}

/**
 * D3 long-content probe on the first grid card (DOM instrumentation, restored
 * afterwards). Injects long values into the card's text slots and reports the
 * worst hidden inner overflow produced, the worst right edge, whether the
 * card grew vertically (values WRAP rather than clip behind the card's
 * overflow-hidden boundary) and the document overflow.
 */
async function gridLongProbe(page: Page, values: { sel: string; text: string }[]) {
  return page.evaluate((vals) => {
    const card = document.querySelector('main div.grid > a') as HTMLElement | null;
    if (!card) {
      return {
        ok: false as const,
        slots: 0,
        maxInner: 0,
        maxRight: 0,
        vw: innerWidth,
        docOver: 0,
        grew: false,
        missing: ['grid card'],
      };
    }
    const hBefore = card.getBoundingClientRect().height;
    const restore: { el: HTMLElement; text: string | null }[] = [];
    const missing: string[] = [];
    for (const v of vals) {
      const el = card.querySelector(v.sel) as HTMLElement | null;
      if (!el) {
        missing.push(v.sel);
        continue;
      }
      restore.push({ el, text: el.textContent });
      el.textContent = v.text;
    }
    let maxInner = 0;
    let maxRight = 0;
    // Same "hidden overflow" semantics as innerOverflow(): intentional
    // scrollers, ellipsis leafs and form-control value scrolling don't count.
    const hidden = (html: HTMLElement) => {
      const tag = html.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return 0;
      const style = getComputedStyle(html);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') return 0;
      if (html.classList.contains('truncate') && html.childElementCount === 0) return 0;
      return Math.max(0, html.scrollWidth - html.clientWidth);
    };
    for (const n of [card, ...card.querySelectorAll('*')]) {
      const html = n as HTMLElement;
      maxInner = Math.max(maxInner, hidden(html));
      maxRight = Math.max(maxRight, Math.round(html.getBoundingClientRect().right));
    }
    const hAfter = card.getBoundingClientRect().height;
    for (const r of restore) r.el.textContent = r.text;
    void card.offsetHeight;
    return {
      ok: true as const,
      slots: restore.length,
      maxInner,
      maxRight,
      vw: innerWidth,
      docOver: Math.max(
        0,
        document.documentElement.scrollWidth - document.documentElement.clientWidth
      ),
      grew: hAfter > hBefore + 1,
      missing,
    };
  }, values);
}

/**
 * D3 long-content probe on the first mobile list row (DOM instrumentation,
 * restored afterwards). Same hidden-overflow semantics as gridLongProbe.
 */
async function listLongProbe(page: Page, values: { sel: string; text: string }[]) {
  return page.evaluate((vals) => {
    const ul = [...document.querySelectorAll('main ul')].find((u) =>
      u.classList.contains('lg:hidden')
    );
    const li = ul?.querySelector('li') as HTMLElement | null;
    if (!li) {
      return {
        ok: false as const,
        slots: 0,
        maxInner: 0,
        maxRight: 0,
        vw: innerWidth,
        docOver: 0,
        grew: false,
        missing: ['list row'],
      };
    }
    const hBefore = li.getBoundingClientRect().height;
    const restore: { el: HTMLElement; text: string | null }[] = [];
    const missing: string[] = [];
    for (const v of vals) {
      const el = li.querySelector(v.sel) as HTMLElement | null;
      if (!el) {
        missing.push(v.sel);
        continue;
      }
      restore.push({ el, text: el.textContent });
      el.textContent = v.text;
    }
    let maxInner = 0;
    let maxRight = 0;
    const hidden = (html: HTMLElement) => {
      const tag = html.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return 0;
      const style = getComputedStyle(html);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') return 0;
      if (html.classList.contains('truncate') && html.childElementCount === 0) return 0;
      return Math.max(0, html.scrollWidth - html.clientWidth);
    };
    for (const n of [li, ...li.querySelectorAll('*')]) {
      const html = n as HTMLElement;
      maxInner = Math.max(maxInner, hidden(html));
      maxRight = Math.max(maxRight, Math.round(html.getBoundingClientRect().right));
    }
    const hAfter = li.getBoundingClientRect().height;
    for (const r of restore) r.el.textContent = r.text;
    void li.offsetHeight;
    return {
      ok: true as const,
      slots: restore.length,
      maxInner,
      maxRight,
      vw: innerWidth,
      docOver: Math.max(
        0,
        document.documentElement.scrollWidth - document.documentElement.clientWidth
      ),
      grew: hAfter > hBefore + 1,
      missing,
    };
  }, values);
}

/**
 * D3 long-content probe on the property detail page (DOM instrumentation,
 * restored afterwards): 80-char token in the title, the project/size/notes
 * KV slots, the current-BMR customer slot and the history meta slot. The
 * title span carries break-all, every other slot break-words — a wrap, never
 * a clip.
 */
async function detailLongProbe(page: Page, values: { sel: string; text: string }[]) {
  return page.evaluate((vals) => {
    const main = document.querySelector('main');
    if (!main) {
      return {
        ok: false as const,
        slots: 0,
        maxInner: 0,
        maxRight: 0,
        vw: innerWidth,
        docOver: 0,
        grew: false,
        missing: ['main'],
      };
    }
    const hBefore = main.getBoundingClientRect().height;
    const restore: { el: HTMLElement; text: string | null }[] = [];
    const missing: string[] = [];
    for (const v of vals) {
      const el = main.querySelector(v.sel) as HTMLElement | null;
      if (!el) {
        missing.push(v.sel);
        continue;
      }
      restore.push({ el, text: el.textContent });
      el.textContent = v.text;
    }
    let maxInner = 0;
    let maxRight = 0;
    const hidden = (html: HTMLElement) => {
      const tag = html.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return 0;
      const style = getComputedStyle(html);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') return 0;
      if (html.classList.contains('truncate') && html.childElementCount === 0) return 0;
      return Math.max(0, html.scrollWidth - html.clientWidth);
    };
    for (const n of [main, ...main.querySelectorAll('*')]) {
      const html = n as HTMLElement;
      maxInner = Math.max(maxInner, hidden(html));
      maxRight = Math.max(maxRight, Math.round(html.getBoundingClientRect().right));
    }
    const hAfter = main.getBoundingClientRect().height;
    for (const r of restore) r.el.textContent = r.text;
    void main.offsetHeight;
    return {
      ok: true as const,
      slots: restore.length,
      maxInner,
      maxRight,
      vw: innerWidth,
      docOver: Math.max(
        0,
        document.documentElement.scrollWidth - document.documentElement.clientWidth
      ),
      grew: hAfter > hBefore + 1,
      missing,
    };
  }, values);
}

/** First AVAILABLE grid-card href (live-resolved so the Remove probe never depends on seed order). */
async function firstAvailableHref(page: Page): Promise<string> {
  await gotoProperties(page, '?status=AVAILABLE');
  const href = await page
    .locator('main div.grid > a:visible')
    .first()
    .getAttribute('href');
  expect(href, 'AVAILABLE listing exposes a property link').toMatch(/^\/properties\//);
  return href as string;
}

test.describe('global properties mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — grid representation, parity, overflow, long content, touch, errors`, async ({
      browser,
    }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await adminLogin(page);
      await gotoProperties(page);

      // --- D1: the grid owns the default mobile presentation (no table in
      // grid mode) and renders property cards.
      const cards = page.locator(GRID_CARDS);
      expect(await cards.count(), 'grid renders property cards').toBeGreaterThanOrEqual(1);
      await expect(page.locator(GRID), 'card grid visible').toBeVisible();
      expect(await page.locator('main table').count(), 'no table in grid mode').toBe(0);

      // --- Data parity: every meaningful desktop field stays represented on
      // the card (project, plot, size, price, status, owner/BMR).
      const first = cards.first();
      const cardText = (await first.innerText()).replace(/\s+/g, ' ');
      for (const label of ['Size', 'Price']) {
        expect(cardText, `card exposes ${label}`).toMatch(new RegExp(label, 'i'));
      }
      expect(
        await first.locator('span.rounded-full:visible').count(),
        'card renders the StatusPill'
      ).toBeGreaterThanOrEqual(1);
      expect(cardText, 'card exposes the owner or the Unallocated fallback').toMatch(
        /Owner:|Unallocated/
      );
      expect(cardText, 'card exposes the plot reference').toMatch(/Plot /);

      // --- D1/D2: no document overflow and no hidden inner overflow anywhere
      // inside <main>.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'no inaccessible inner overflow').toBeLessThanOrEqual(1);
      const widest = await page
        .locator('main *')
        .evaluateAll(
          (els, vw) => Math.max(0, ...els.map((el) => el.getBoundingClientRect().width - vw)),
          w
        );
      expect(widest, 'no element wider than the viewport').toBeLessThanOrEqual(1);

      // --- D3 long content: an 80-char unbroken token in the project, plot
      // and owner slots must wrap inside the card instead of being clipped by
      // its overflow-hidden boundary (pre-fix: 364px clipped at 320px).
      const probe = await gridLongProbe(page, [
        { sel: ':scope > div:nth-child(2) > p', text: LONG_PROJECT_SPACED },
        { sel: ':scope > div:nth-child(3) > p', text: TOKEN_80 },
        { sel: ':scope > div:last-child > p', text: `Owner: ${TOKEN_80}` },
      ]);
      expect(probe.ok, 'grid card exposes long-content slots').toBe(true);
      expect(probe.missing, 'all probed grid slots exist').toEqual([]);
      expect(probe.slots, 'three grid slots probed').toBe(3);
      expect(probe.maxInner, '80-char token wraps inside the grid card').toBeLessThanOrEqual(1);
      expect(probe.maxRight, 'token stays inside the viewport').toBeLessThanOrEqual(probe.vw + 1);
      expect(probe.docOver, 'token creates no document overflow').toBeLessThanOrEqual(1);
      expect(probe.grew, 'card grows vertically — values wrap, never clip').toBe(true);

      const spaced = await gridLongProbe(page, [
        { sel: ':scope > div:nth-child(2) > p', text: LONG_PROJECT_SPACED },
        { sel: ':scope > div:last-child > p', text: `Owner: ${LONG_OWNER_SPACED}` },
      ]);
      expect(spaced.ok, 'spaced long-value probe runs').toBe(true);
      expect(spaced.maxInner, 'long spaced values cause no overflow').toBeLessThanOrEqual(1);
      expect(spaced.grew, 'long spaced values wrap to more lines').toBe(true);
      expect(spaced.docOver, 'long spaced values cause no document overflow').toBeLessThanOrEqual(1);

      // --- Properties-owned negatives: no action menu and no listing select/
      // listbox (asserted explicitly, never skipped); exactly one search form.
      expect(await page.locator('main [role="menu"]:visible').count(), 'no Properties menu').toBe(0);
      expect(await page.locator('main [role="listbox"]:visible').count(), 'no listing listbox').toBe(0);
      expect(
        await page.locator('main [aria-haspopup="listbox"]:visible').count(),
        'no listing select trigger'
      ).toBe(0);
      expect(await page.locator('main form[role="search"]:visible').count(), 'one search form').toBe(1);

      // --- D4 touch bar (Properties-owned controls only — see header).
      const cta = page.locator('main a:visible').filter({ hasText: 'New Property' }).first();
      expect(await cta.count(), 'page-level New Property CTA present').toBe(1);
      await cta.scrollIntoViewIfNeeded();
      const ctaBox = await touchBox(cta);
      expect(ctaBox.h, 'New Property CTA height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(ctaBox.w, 'New Property CTA width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      // The whole grid card is a single tap target into the detail page.
      expect(await cards.count(), 'enough cards for the touch sample').toBeGreaterThanOrEqual(3);
      for (let i = 0; i < 3; i++) {
        const box = await touchBox(cards.nth(i));
        expect(box.h, `card ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `card ${i} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }

      // --- Errors.
      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);

      if (w === 320 || w === 390 || w === 440) {
        await page.screenshot({ path: path.join(SHOTS, `properties-grid-${w}.png`), fullPage: true });
      }
      await ctx.close();
    });
  }

  for (const w of WIDTHS) {
    test(`mobile ${w}px — list representation, parity, overflow, long content, touch, errors`, async ({
      browser,
    }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await adminLogin(page);
      await gotoProperties(page, '?view=list');

      // --- D1: the mobile card list owns the presentation below lg; the
      // desktop table stays hidden (assertions are :visible-scoped so the
      // hidden twin can never satisfy them). Every desktop column stays
      // represented on the row.
      const rows = page.locator(LIST_ROWS);
      expect(await rows.count(), 'mobile list renders property rows').toBeGreaterThanOrEqual(1);
      await expect(page.locator(LIST_UL), 'mobile list visible').toBeVisible();
      await expect(page.locator(TABLE), 'desktop table hidden on mobile').toBeHidden();

      const first = rows.first();
      const rowText = (await first.innerText()).replace(/\s+/g, ' ');
      for (const label of ['Project', 'Owner / BMR', 'Size', 'Price', 'Open']) {
        expect(rowText, `row exposes ${label}`).toMatch(new RegExp(label, 'i'));
      }
      expect(
        await first.locator('span.rounded-full:visible').count(),
        'row renders the StatusPill'
      ).toBeGreaterThanOrEqual(1);

      // --- D1/D2: containment.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'no inaccessible inner overflow').toBeLessThanOrEqual(1);
      const widest = await page
        .locator('main *')
        .evaluateAll(
          (els, vw) => Math.max(0, ...els.map((el) => el.getBoundingClientRect().width - vw)),
          w
        );
      expect(widest, 'no element wider than the viewport').toBeLessThanOrEqual(1);

      // --- D3 long content (pre-fix: the row dl clipped 494px at 320px).
      const probe = await listLongProbe(page, [
        { sel: ':scope > div:first-of-type a', text: TOKEN_80 },
        { sel: ':scope dl > div:nth-of-type(1) dd', text: `Project ${TOKEN_80} Extension Phase Nine` },
        { sel: ':scope dl > div:nth-of-type(2) dd', text: TOKEN_80 },
      ]);
      expect(probe.ok, 'list row exposes long-content slots').toBe(true);
      expect(probe.missing, 'all probed list slots exist').toEqual([]);
      expect(probe.slots, 'three list slots probed').toBe(3);
      expect(probe.maxInner, '80-char token wraps inside the list row').toBeLessThanOrEqual(1);
      expect(probe.maxRight, 'token stays inside the viewport').toBeLessThanOrEqual(probe.vw + 1);
      expect(probe.docOver, 'token creates no document overflow').toBeLessThanOrEqual(1);
      expect(probe.grew, 'row grows vertically — values wrap, never clip').toBe(true);

      // --- D4 touch bar: title links and Open actions clear 44px.
      expect(await rows.count(), 'enough rows for the touch sample').toBeGreaterThanOrEqual(3);
      for (let i = 0; i < 3; i++) {
        const row = rows.nth(i);
        const title = row.locator(':scope > div:first-of-type a:visible').first();
        await title.scrollIntoViewIfNeeded();
        const tBox = await touchBox(title);
        expect(tBox.h, `row ${i} title height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(tBox.w, `row ${i} title width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);

        const open = row.getByRole('link', { name: 'Open', exact: true });
        const oBox = await touchBox(open);
        expect(oBox.h, `row ${i} Open height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(oBox.w, `row ${i} Open width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }

      // --- Errors.
      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);

      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, `properties-list-${w}.png`), fullPage: true });
      }
      await ctx.close();
    });
  }

  // --- D8: search, status filter, view toggle and pagination at the priority
  // phone widths.
  for (const w of [320, 390, 440]) {
    test(`mobile ${w}px — search, filters, view toggle and pagination work without overflow`, async ({
      browser,
    }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await adminLogin(page);

      // Search: submit narrows the listing and keeps it contained.
      await gotoProperties(page, '?view=list');
      const plot = (
        await page.locator('main ul.lg\\:hidden > li:visible > div:first-of-type a:visible').first().innerText()
      ).trim();
      expect(plot.length, 'seed plot reference readable').toBeGreaterThan(0);
      await page.locator(SEARCH_INPUT).fill(plot);
      await page.locator(SEARCH_INPUT).press('Enter');
      await page.waitForURL(new RegExp(`q=${encodeURIComponent(plot)}`), { timeout: 15000 });
      await waitForListing(page);
      const hits = page.locator(LIST_ROWS);
      expect(await hits.count(), 'search narrows to matching properties').toBeGreaterThanOrEqual(1);
      const hitText = (await hits.first().innerText()).replace(/\s+/g, ' ');
      expect(hitText, 'search result matches the query').toContain(plot);
      expect(await docOverflow(page), 'search keeps document overflow at 0').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'search keeps inner overflow at 0').toBeLessThanOrEqual(1);
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'properties-search-390.png'), fullPage: true });
      }

      // Empty state: a no-match query renders the EmptyState, keeps the query
      // in the box and never overflows.
      await gotoProperties(page, `?q=${NO_MATCH_QUERY}`);
      await expect(page.getByText('No properties found'), 'empty state renders').toBeVisible();
      expect(await page.locator(GRID_CARDS).count(), 'no cards for a no-match query').toBe(0);
      await expect(page.locator(SEARCH_INPUT), 'query preserved in the search box').toHaveValue(
        NO_MATCH_QUERY
      );
      expect(await docOverflow(page), 'empty state overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'empty state inner overflow').toBeLessThanOrEqual(1);

      // Status filter: Available narrows to available plots only; All clears.
      await gotoProperties(page);
      await page.locator('main a:visible').filter({ hasText: 'Available' }).first().click();
      await page.waitForURL(/status=AVAILABLE/, { timeout: 15000 });
      await waitForListing(page);
      const availCards = page.locator(GRID_CARDS);
      expect(await availCards.count(), 'Available filter renders cards').toBeGreaterThanOrEqual(1);
      for (let i = 0; i < Math.min(3, await availCards.count()); i++) {
        const pill = await availCards.nth(i).locator('span.rounded-full:visible').first().innerText();
        expect(pill.trim(), `card ${i} is Available`).toBe('Available');
      }
      expect(await docOverflow(page), 'filtered overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'filtered inner overflow').toBeLessThanOrEqual(1);
      await page.locator('main a:visible').filter({ hasText: 'All' }).first().click();
      await page.waitForURL(/properties(\?|$)/, { timeout: 15000 });
      await waitForListing(page);
      expect(await page.locator(GRID_CARDS).count(), 'All restores the grid').toBeGreaterThanOrEqual(1);

      // View toggle: grid <-> list preserves the query string and swaps the
      // representation without overflow.
      await gotoProperties(page, '?view=list');
      await page.locator('main a:visible').filter({ hasText: 'Grid' }).first().click();
      await page.waitForURL(/view=grid/, { timeout: 15000 });
      await waitForListing(page);
      await expect(page.locator(GRID), 'Grid toggle shows the grid').toBeVisible();
      expect(await docOverflow(page), 'grid-toggle overflow').toBeLessThanOrEqual(1);
      await page.locator('main a:visible').filter({ hasText: 'List' }).first().click();
      await page.waitForURL(/view=list/, { timeout: 15000 });
      await waitForListing(page);
      await expect(page.locator(LIST_UL), 'List toggle shows the mobile list').toBeVisible();
      expect(await docOverflow(page), 'list-toggle overflow').toBeLessThanOrEqual(1);

      // Pagination: 90 seeded plots over a 50/page listing — Next moves to
      // page 2, Previous returns, no overflow either way.
      await gotoProperties(page);
      const subtitle = await page.locator('main h1 + p').first().innerText();
      const total = Number(subtitle.replace(/[^0-9]/g, '').slice(0, 6)) || 0;
      expect(total, 'seeded total parsed').toBeGreaterThan(50);
      const nav = page.locator(PAGINATION);
      await expect(nav, 'pagination visible').toBeVisible();
      await nav.getByRole('link', { name: 'Next' }).click();
      await page.waitForURL(/page=2/, { timeout: 15000 });
      await waitForListing(page);
      expect(await page.locator(GRID_CARDS).count(), 'page 2 renders cards').toBeGreaterThanOrEqual(1);
      await expect(
        page.locator('main nav a[aria-current="page"]:visible'),
        'page 2 marked current'
      ).toHaveText('2');
      expect(await docOverflow(page), 'page 2 overflow').toBeLessThanOrEqual(1);
      await page.locator(PAGINATION).getByRole('link', { name: 'Previous' }).click();
      await page.waitForURL(/properties(\?|$)/, { timeout: 15000 });
      await waitForListing(page);
      expect(await page.locator(GRID_CARDS).count(), 'back on page 1').toBeGreaterThanOrEqual(1);
      expect(await docOverflow(page), 'back-to-page-1 overflow').toBeLessThanOrEqual(1);

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }

  // --- D5/D6: the Create (New Property) page-level form — no dialog.
  for (const w of [320, 390]) {
    test(`mobile ${w}px — create form contained, validation, dropdown, long values, touch, cancel`, async ({
      browser,
    }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await adminLogin(page);
      await gotoProperties(page);

      // Enter through the page CTA so Cancel has real history to return to.
      await page
        .locator('main a:visible')
        .filter({ hasText: 'New Property' })
        .first()
        .click({ timeout: 15000 });
      await page.waitForURL(/\/properties\/new/, { timeout: 15000 });
      await expect(page.locator('main h1'), 'create page heading').toHaveText('New Property');

      // Contained: document + inner overflow and every field inside the viewport.
      expect(await docOverflow(page), 'create page document overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'create page inner overflow').toBeLessThanOrEqual(1);
      const fieldFit = await page.evaluate(() => {
        const vw = window.innerWidth;
        const els = [...document.querySelectorAll('main input:not([type="hidden"]), main textarea, main button')];
        const offenders = els
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.right > vw + 1 || r.left < -1);
          })
          .map(
            (el) =>
              (el as HTMLInputElement).name ||
              (el as HTMLElement).textContent?.slice(0, 20) ||
              'el'
          );
        return { offenders, count: els.length };
      });
      expect(fieldFit.count, 'create form fields render').toBeGreaterThanOrEqual(7);
      expect(fieldFit.offenders, 'every field/button fits the viewport').toEqual([]);

      // Validation: submitting the empty form never leaves the page (nothing
      // is created — the project guard prevents submit and the browser blocks
      // the required plot/price fields).
      await page.getByRole('button', { name: 'Create Property' }).click();
      await expect(page, 'empty submit does not navigate').toHaveURL(/\/properties\/new/);
      const plotState = await page
        .locator('main input[name="plotNumber"]')
        .evaluate((el) => ({
          invalid: (el as HTMLInputElement).matches(':invalid'),
          message: (el as HTMLInputElement).validationMessage,
          value: (el as HTMLInputElement).value,
        }));
      expect(plotState.value, 'no plot number was entered').toBe('');
      expect(plotState.invalid, 'required plot number reports invalid').toBe(true);
      expect(plotState.message, 'browser validation message present').not.toBe('');

      // With plot + price filled the client-side project guard reports
      // inline instead of submitting (still no record created).
      await page.locator('main input[name="plotNumber"]').fill('PROBE-1');
      await page.locator('main input[name="price"]').fill('100000');
      await page.getByRole('button', { name: 'Create Property' }).click();
      await expect(
        page.getByText('Project is required'),
        'project guard message visible'
      ).toBeVisible();
      await expect(page, 'guarded submit does not navigate').toHaveURL(/\/properties\/new/);

      // D6 dropdown: the Properties-owned MeridianSelect opens inside the
      // viewport, selects, and dismisses via Escape and outside press.
      const trigger = page.getByRole('button', { name: 'Project', exact: true });
      await expect(trigger, 'project select trigger visible').toBeVisible();
      const triggerBox = await touchBox(trigger);
      expect(triggerBox.h, 'select trigger height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      await trigger.click();
      const listbox = page.locator('[role="listbox"][aria-label="Project options"]:visible');
      await expect(listbox, 'project listbox opens').toBeVisible();
      expect(await inViewport(listbox), 'listbox inside the viewport').toBe(true);
      expect(
        await listbox.evaluate((n) => (n as HTMLElement).scrollWidth - (n as HTMLElement).clientWidth),
        'listbox has no horizontal overflow'
      ).toBeLessThanOrEqual(1);
      const options = listbox.getByRole('option');
      expect(await options.count(), 'project options render').toBeGreaterThanOrEqual(1);
      const optionBox = await touchBox(options.first());
      expect(optionBox.h, 'option row height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      await options.first().click();
      await expect(listbox, 'selection closes the listbox').toBeHidden();
      await expect(trigger, 'trigger shows the selection').not.toContainText('Select a project');

      // Escape dismissal.
      await trigger.click();
      await expect(listbox, 'listbox reopens').toBeVisible();
      await page.keyboard.press('Escape');
      await expect(listbox, 'Escape closes the listbox').toBeHidden();

      // Outside-press dismissal.
      await trigger.click();
      await expect(listbox, 'listbox reopens for outside press').toBeVisible();
      await page.locator('main h1').click();
      await expect(listbox, 'outside press closes the listbox').toBeHidden();

      // Long values typed for real: 80-char unbroken plot number, long unit
      // and long notes must not push any field past the viewport.
      await page.locator('main input[name="plotNumber"]').fill(TOKEN_80);
      await page.locator('main input[name="sizeUnit"]').fill(TOKEN_80);
      await page.locator('main textarea[name="notes"]').fill(LONG_NOTES);
      expect(await docOverflow(page), 'long values create no document overflow').toBeLessThanOrEqual(1);
      expect(
        await innerOverflow(page, 'main *:not(input):not(textarea):not(select)'),
        'long values create no layout inner overflow'
      ).toBeLessThanOrEqual(1);
      const stillFits = await page.evaluate(() => {
        const vw = window.innerWidth;
        const els = [...document.querySelectorAll('main input:not([type="hidden"]), main textarea')];
        return els.every((el) => {
          const r = el.getBoundingClientRect();
          return r.width === 0 || (r.right <= vw + 1 && r.left >= -1);
        });
      });
      expect(stillFits, 'long-value fields stay inside the viewport').toBe(true);
      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'properties-create-long-320.png'), fullPage: true });
      }

      // --- D4 touch bar: the form actions clear 44px.
      for (const name of ['Cancel', 'Create Property']) {
        const b = page.getByRole('button', { name, exact: true });
        await expect(b, `${name} visible`).toBeVisible();
        const box = await touchBox(b);
        expect(box.h, `${name} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `${name} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }

      // Cancel returns to the listing without creating anything.
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.waitForURL(/\/properties$/, { timeout: 15000 });
      await expect(page.locator('main h1'), 'back on the listing').toContainText('Properties');

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }

  // --- Detail + edit dialog (D2/D3/D4/D5) on the BOOKED fixture that carries
  // a current BMR, ownership history and activity, so every detail surface
  // renders.
  for (const w of [320, 390]) {
    test(`mobile ${w}px — detail parity, long content, touch, edit dialog fit + dismissals`, async ({
      browser,
    }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await adminLogin(page);
      await page.goto(`${BASE}/properties/${BOOKED_ID}`);
      await expect(page.locator('main h1').first(), 'detail heading').toContainText('Plot', {
        timeout: 15000,
      });

      // --- Parity: the six property KVs, the current-BMR card, the history
      // card and the activity timeline all render with linked content.
      const dl = page.locator('main dl').first();
      await expect(dl, 'property information renders').toBeVisible();
      for (const label of ['Project', 'BMR', 'Size', 'Price', 'Status', 'Notes']) {
        await expect(
          page.locator('main dl dt:visible').filter({ hasText: new RegExp(`^${label}$`, 'i') }),
          `detail exposes ${label}`
        ).toHaveCount(1);
      }
      await expect(
        page.locator('main').getByText('Current BMR', { exact: true }).first(),
        'current BMR card renders'
      ).toBeVisible();
      await expect(
        page.locator('main a[href^="/bmrs/"]:visible').first(),
        'current BMR links out'
      ).toBeVisible();
      await expect(
        page.locator('main').getByText('BMR / Ownership History', { exact: false }).first(),
        'history card renders'
      ).toBeVisible();
      await expect(
        page.locator('main').getByText('Activity', { exact: false }).first(),
        'activity timeline renders'
      ).toBeVisible();

      expect(await docOverflow(page), 'detail document overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'detail inner overflow').toBeLessThanOrEqual(1);

      // --- D3 long content on the detail page (pre-fix: the page wrapper
      // clipped 1339px at 320px with content painted 411px past the viewport).
      const probe = await detailLongProbe(page, [
        { sel: 'h1 span', text: `Plot ${TOKEN_80}` },
        { sel: 'dl > div:nth-of-type(1) dd', text: LONG_PROJECT_SPACED },
        { sel: 'dl > div:nth-of-type(6) dd', text: LONG_NOTES },
      ]);
      expect(probe.ok, 'detail exposes long-content slots').toBe(true);
      expect(probe.missing, 'all probed detail slots exist').toEqual([]);
      expect(probe.slots, 'three detail slots probed').toBe(3);
      expect(probe.maxInner, 'long values wrap on the detail page').toBeLessThanOrEqual(1);
      expect(probe.maxRight, 'long values stay inside the viewport').toBeLessThanOrEqual(probe.vw + 1);
      expect(probe.docOver, 'long values cause no document overflow').toBeLessThanOrEqual(1);

      // --- D4 touch bar on the Properties-owned detail Edit control.
      const editBtn = page.locator('main').getByRole('button', { name: 'Edit', exact: true });
      await expect(editBtn, 'Edit visible').toBeVisible();
      const eBox = await touchBox(editBtn);
      expect(eBox.h, 'Edit height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(eBox.w, 'Edit width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      // --- Edit dialog: opens from the detail header, stays inside the
      // viewport, its body scrolls rather than clipping, its footer actions
      // clear the 44px bar, and all three dismissals (Escape, overlay click,
      // Cancel) close it without leaving the page. Nothing is submitted, so
      // no record is mutated.
      await editBtn.click();
      const editDlg = page.locator(EDIT_DLG);
      await expect(editDlg, 'edit dialog opens').toBeVisible();
      await expect(
        editDlg.getByRole('heading', { name: 'Edit Property' }),
        'edit dialog titled'
      ).toBeVisible();
      const editPanel = editDlg.locator('.sheet-panel');
      expect(await inViewport(editPanel), 'edit panel inside the viewport').toBe(true);
      expect(
        await editPanel.evaluate(
          (n) => (n as HTMLElement).scrollWidth - (n as HTMLElement).clientWidth
        ),
        'edit panel has no horizontal overflow'
      ).toBeLessThanOrEqual(1);
      expect(await docOverflow(page), 'edit dialog causes no document overflow').toBeLessThanOrEqual(1);

      const editBody = editDlg.locator('div.min-h-0.flex-1.overflow-y-auto').first();
      await expect(editBody, 'edit body scroll region present').toBeVisible();
      expect(
        await editBody.evaluate(
          (n) => (n as HTMLElement).scrollHeight >= (n as HTMLElement).clientHeight
        ),
        'edit body is internally scrollable, never clipped'
      ).toBe(true);

      for (const name of ['Cancel', 'Save']) {
        const b = editDlg.getByRole('button', { name, exact: true });
        await expect(b, `edit dialog ${name} visible`).toBeVisible();
        const box = await touchBox(b);
        expect(box.h, `edit dialog ${name} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `edit dialog ${name} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'properties-edit-dialog-390.png') });
      }
      // Dismissal 1 — Escape.
      await page.keyboard.press('Escape');
      await expect(editDlg, 'Escape closes the edit dialog').toBeHidden();

      // Dismissal 2 — clicking the overlay outside the panel.
      await editBtn.click();
      await expect(editDlg, 'edit dialog reopens').toBeVisible();
      await editDlg.click({ position: { x: 2, y: 2 } });
      await expect(editDlg, 'overlay click closes the edit dialog').toBeHidden();

      // Dismissal 3 — the Cancel button.
      await editBtn.click();
      await expect(editDlg, 'edit dialog reopens for Cancel').toBeVisible();
      await editDlg.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(editDlg, 'Cancel closes the edit dialog').toBeHidden();
      await expect(page.locator('main h1').first(), 'still on the detail page').toContainText('Plot');

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);

      await page.screenshot({ path: path.join(SHOTS, `properties-detail-${w}.png`), fullPage: true });
      await ctx.close();
    });
  }

  // --- Remove dialog on an AVAILABLE property: opens, stays contained, and
  // Cancel dismisses it without removing anything (nothing destructive runs).
  for (const w of [320, 390]) {
    test(`mobile ${w}px — remove dialog contained, cancel dismisses without mutation`, async ({
      browser,
    }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await adminLogin(page);
      const href = await firstAvailableHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1').first(), 'detail heading').toContainText('Plot', {
        timeout: 15000,
      });

      const rmBtn = page.locator('main').getByRole('button', { name: 'Remove', exact: true });
      await expect(rmBtn, 'Remove visible on an AVAILABLE property (ADMIN)').toBeVisible();
      const rBox = await touchBox(rmBtn);
      expect(rBox.h, 'Remove height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(rBox.w, 'Remove width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      await rmBtn.click();
      const removeDlg = page.locator(REMOVE_DLG);
      await expect(removeDlg, 'remove dialog opens').toBeVisible();
      const removePanel = removeDlg.locator('.sheet-panel');
      expect(await inViewport(removePanel), 'remove panel inside the viewport').toBe(true);
      expect(await docOverflow(page), 'remove dialog causes no document overflow').toBeLessThanOrEqual(1);
      await expect(
        removeDlg.getByRole('button', { name: 'Cancel', exact: true }),
        'remove dialog Cancel visible'
      ).toBeVisible();
      await removeDlg.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(removeDlg, 'remove dialog Cancel dismisses it').toBeHidden();
      await expect(page.locator('main h1').first(), 'property still present after Cancel').toContainText(
        'Plot'
      );

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }

  // --- PDF sheet on the BOOKED detail: opens, stays contained, Escape
  // dismisses it — never generated, so no file work runs.
  test('mobile 390px — PDF dialog contained and dismissible', async ({ browser }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await adminLogin(page);
    await page.goto(`${BASE}/properties/${BOOKED_ID}`);
    await expect(page.locator('main h1').first(), 'detail heading').toContainText('Plot', {
      timeout: 15000,
    });

    const pdfBtn = page.locator('main').getByRole('button', { name: 'Generate PDF' });
    await expect(pdfBtn, 'PDF entry visible').toBeVisible();
    await pdfBtn.click();
    const pdfDlg = page.locator(PDF_DLG);
    await expect(pdfDlg, 'PDF dialog opens').toBeVisible();
    const pdfPanel = pdfDlg.locator('.sheet-panel');
    expect(await inViewport(pdfPanel), 'PDF panel inside the viewport').toBe(true);
    expect(await docOverflow(page), 'PDF dialog causes no document overflow').toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, 'properties-pdf-dialog-390.png') });
    await page.keyboard.press('Escape');
    await expect(pdfDlg, 'Escape closes the PDF dialog').toBeHidden();

    expect(errs.consoleErrors, 'console errors').toEqual([]);
    expect(errs.pageErrors, 'page errors').toEqual([]);
    await ctx.close();
  });

  // --- Desktop regression: at 1280 both representations keep their geometry
  // and density, and the dialogs stay correct.
  test('desktop 1280px — grid + table geometry preserved, no overflow, density kept', async ({
    browser,
  }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await adminLogin(page);

    // Grid (default): multi-column, desktop CTA density kept.
    await gotoProperties(page);
    await expect(page.locator(GRID), 'desktop grid visible').toBeVisible();
    expect(await page.locator(GRID_CARDS).count(), 'desktop grid renders cards').toBeGreaterThanOrEqual(1);
    const gridCols = await page
      .locator(GRID)
      .evaluate((n) => getComputedStyle(n as HTMLElement).gridTemplateColumns.split(' ').length);
    expect(gridCols, 'desktop grid stays multi-column').toBeGreaterThanOrEqual(2);
    expect(await docOverflow(page), 'desktop grid document overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'desktop grid inner overflow').toBeLessThanOrEqual(1);
    const ctaBox = await touchBox(
      page.locator('main a:visible').filter({ hasText: 'New Property' }).first()
    );
    expect(ctaBox.h, 'desktop CTA keeps its 32px density').toBeLessThanOrEqual(36);

    // List: the desktop table owns the presentation, the mobile list hides.
    await gotoProperties(page, '?view=list');
    await expect(page.locator(TABLE), 'desktop table visible').toBeVisible();
    await expect(page.locator('main ul.lg\\:hidden'), 'mobile list hidden at 1280').toBeHidden();
    const rows = page.locator('main table tbody tr:visible');
    expect(await rows.count(), 'table renders rows').toBeGreaterThanOrEqual(1);
    for (const h of ['Plot', 'Project', 'Owner / BMR', 'Size', 'Price', 'Status']) {
      await expect(
        page.locator('main table th:visible').filter({ hasText: h }),
        `table keeps the ${h} column`
      ).toBeVisible();
    }
    expect(await docOverflow(page), 'desktop table document overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'desktop table inner overflow').toBeLessThanOrEqual(1);

    // Detail + create stay correct at desktop width.
    await page.goto(`${BASE}/properties/${BOOKED_ID}`);
    await expect(page.locator('main h1').first(), 'desktop detail heading').toContainText('Plot', {
      timeout: 15000,
    });
    expect(await docOverflow(page), 'desktop detail overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'desktop detail inner overflow').toBeLessThanOrEqual(1);
    await page.goto(`${BASE}/properties/new`);
    await expect(page.locator('main h1'), 'desktop create heading').toHaveText('New Property');
    expect(await docOverflow(page), 'desktop create overflow').toBeLessThanOrEqual(1);

    await page.goto(`${BASE}/properties`);
    await waitForListing(page);
    await page.screenshot({ path: path.join(SHOTS, 'properties-grid-1280.png'), fullPage: true });

    expect(errs.consoleErrors, 'desktop console errors').toEqual([]);
    expect(errs.pageErrors, 'desktop page errors').toEqual([]);
    await ctx.close();
  });

  // --- STAFF (non-destructive role): the listing, create entry and detail
  // render with Edit, but the Remove control never appears.
  test('mobile 390px — STAFF sees normal actions but no destructive controls', async ({
    browser,
  }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await staffLogin(page);
    await gotoProperties(page);

    expect(await page.locator(GRID_CARDS).count(), 'STAFF sees the grid').toBeGreaterThanOrEqual(1);
    const staffCta = page.locator('main a:visible').filter({ hasText: 'New Property' }).first();
    expect(await staffCta.count(), 'STAFF keeps the New Property entry').toBe(1);
    const staffCtaBox = await touchBox(staffCta);
    expect(staffCtaBox.h, 'STAFF CTA height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
    expect(await docOverflow(page), 'STAFF listing overflow').toBeLessThanOrEqual(1);

    await page.goto(`${BASE}/properties/${BOOKED_ID}`);
    await expect(page.locator('main h1').first(), 'STAFF detail heading').toContainText('Plot', {
      timeout: 15000,
    });
    await expect(
      page.locator('main').getByRole('button', { name: 'Edit', exact: true }),
      'STAFF keeps Edit'
    ).toBeVisible();
    expect(
      await page.locator('main').getByRole('button', { name: 'Remove', exact: true }).count(),
      'STAFF sees no Remove on the detail'
    ).toBe(0);
    expect(await page.locator('main dl').count(), 'STAFF still sees property information').toBeGreaterThanOrEqual(
      1
    );
    expect(await docOverflow(page), 'STAFF detail overflow').toBeLessThanOrEqual(1);

    const href = await firstAvailableHref(page);
    await page.goto(BASE + href);
    await expect(page.locator('main h1').first(), 'STAFF AVAILABLE heading').toContainText('Plot', {
      timeout: 15000,
    });
    expect(
      await page.locator('main').getByRole('button', { name: 'Remove', exact: true }).count(),
      'STAFF sees no Remove even on an AVAILABLE property'
    ).toBe(0);

    expect(errs.consoleErrors, 'STAFF console errors').toEqual([]);
    expect(errs.pageErrors, 'STAFF page errors').toEqual([]);
    await ctx.close();
  });

  // --- Tablet regression (768px, still below lg): the grid still owns the
  // default presentation, wraps every 80-char probe, stays overflow-free and
  // keeps the Properties-owned CTA on the 44px bar.
  test('tablet 768px — grid ownership, containment, long content, touch, errors', async ({
    browser,
  }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({
      viewport: { width: 768, height: 1024 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await adminLogin(page);
    await gotoProperties(page);

    const cards = page.locator(GRID_CARDS);
    expect(await cards.count(), 'tablet renders the grid').toBeGreaterThanOrEqual(1);
    await expect(page.locator(TABLE), 'no table in grid mode on the tablet').toHaveCount(0);
    expect(await docOverflow(page), 'tablet document overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'tablet hidden inner overflow').toBeLessThanOrEqual(1);

    const probe = await gridLongProbe(page, [
      { sel: ':scope > div:nth-child(2) > p', text: LONG_PROJECT_SPACED },
      { sel: ':scope > div:nth-child(3) > p', text: TOKEN_80 },
      { sel: ':scope > div:last-child > p', text: `Owner: ${TOKEN_80}` },
    ]);
    expect(probe.ok, 'tablet grid exposes long-content slots').toBe(true);
    expect(probe.missing, 'all probed tablet slots exist').toEqual([]);
    expect(probe.slots, 'three tablet slots probed').toBe(3);
    expect(probe.maxInner, 'tablet token wraps').toBeLessThanOrEqual(1);
    expect(probe.maxRight, 'tablet token stays inside the viewport').toBeLessThanOrEqual(probe.vw + 1);
    expect(probe.docOver, 'tablet token creates no document overflow').toBeLessThanOrEqual(1);
    expect(probe.grew, 'tablet card grows vertically — values wrap, never clip').toBe(true);

    // The 44px bar resets at sm by design (min-h-11 sm:min-h-0), so at 768px
    // the CTA keeps its desktop 32px density — asserted here to lock the
    // reset, exactly as the desktop test does.
    const cta = page.locator('main a:visible').filter({ hasText: 'New Property' }).first();
    const ctaBox = await touchBox(cta);
    expect(ctaBox.h, 'tablet CTA keeps its 32px density').toBeLessThanOrEqual(36);

    await page.screenshot({ path: path.join(SHOTS, 'properties-grid-768.png'), fullPage: true });

    expect(errs.consoleErrors, 'tablet console errors').toEqual([]);
    expect(errs.pageErrors, 'tablet page errors').toEqual([]);
    await ctx.close();
  });
});
