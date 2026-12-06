import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'customers-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix (all < sm — the mobile card list owns them).
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;

// Meridian mobile touch bar (44px), applied to Customers-owned actionable
// controls only — exactly as the Activity / Documents / Trash / Settlements
// audits scoped it. Live pre-fix probes (320/390):
//   New Customer CTA         116x32  -> min-h-11 sm:min-h-0
//   card title links          ~91x19 -> inline-flex min-h-[44px] (settlements pattern)
//   card Open links           81x36  -> min-h-[44px]
//   Remove customer           34x34  -> min-h-11 min-w-11 lg:min-h-0 lg:min-w-0
//                                        (CustomerRemoveButton wrapper only)
//   detail Edit               53x32  -> min-h-11 sm:min-h-0
//   detail New BMR            62x20  -> min-h-11 sm:min-h-0
//   detail Add document      116x32  -> min-h-11 sm:min-h-0
//   detail Download           ~57x16 -> min-h-11 sm:min-h-0
//   create Cancel/Create      70/129x36 -> min-h-11 sm:min-h-0 (header + footer)
//   create Add phone number  162x32 -> min-h-11 sm:min-h-0
//   phone-row Primary         58x23  -> min-h-11 sm:min-h-0
//   phone-row Remove          26x26  -> min-h-11 min-w-11 sm:min-h-0 sm:min-w-0
// Shared primitives are deliberately NOT held to the bar (measured for
// visibility/containment only, per the sibling suites): SearchBar input h-9,
// Pagination links, PageHeader Back link, the shared Button sizes at >=sm,
// the ConfirmDialog footer pair, DocumentRemoveButton (shared with BMR docs),
// and the shared ActivityTimeline entity links (their own suite owns them).
const TOUCH = 44;

// Representative unbroken token: the 80-char class every sibling audit used to
// prove hidden inner overflow.
const TOKEN_80 = 'X'.repeat(80);
const LONG_EMAIL = `customer.${'x'.repeat(60)}@extremely-long-domain-name-for-testing.example.museum`;
const LONG_ADDRESS = `House 123456 Road 987654 Block 4321 Area Twelvebagan Mohammadpur Dhaka ${'Bangladesh'.repeat(6)}`;
const LONG_NAME_WITH_SPACES = 'Verylongcustomer Givenname Middlename Surname'.repeat(6).trim();
const NO_MATCH_QUERY = 'zzz-no-such-customer-anywhere';

/**
 * Fixtures (resolved from the live canonical seed — read-only):
 *  - Rezaul Karim has 3 phone numbers AND customer_documents rows, so the
 *    detail-page phone slot, the Documents card and the Download action all
 *    render for the long-content and touch probes.
 *  - The first card of the unfiltered listing is the seed-stable "ABDUL KABIR".
 */
const DOCS_CUSTOMER_ID = '00000000-0000-4000-8000-de0000000201';
const DOCS_CUSTOMER_NAME = 'Rezaul Karim';
const FIRST_CARD_NAME = 'ABDUL KABIR';

/**
 * Global /customers rendering model (live-probed): a server GET page that
 * renders a desktop <table> from lg up and a card <ul> below lg, sharing one
 * rounded/overflow-hidden container with the shared Pagination. Customers owns
 * no select/listbox and no action menu — the negatives for both are asserted
 * explicitly, never skipped. Selectors are scoped to <main> + :visible (with
 * the CSS-escaped breakpoint class for the card list) so the hidden desktop
 * twin can never satisfy a mobile assertion.
 */
const CARDS = 'main ul.lg\\:hidden > li:visible';
const TABLE = 'main table:visible';
const TABLE_ROWS = 'main table tbody tr:visible';
const SEARCH_INPUT = 'main form[role="search"] input[name="q"]:visible';
const PAGINATION = 'main nav:visible';
const REMOVE_BTNS = 'main button[aria-label="Remove customer"]:visible';
const EDIT_DLG = '[role="dialog"]:has(h3:text-is("Edit customer information")):visible';
const REMOVE_DLG = '[role="dialog"]:has(h3:text-is("Remove this customer?")):visible';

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


/** ADMIN (MFA) — sees the Remove actions and the ADMIN-only document entry points. */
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

/** STAFF (no MFA) — permission-sensitive probe: no destructive/admin controls. */
async function staffLogin(page: Page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}

/** The listing streams its rows after the heading — wait for a real rendered state. */
async function waitForCustomers(page: Page) {
  await page.waitForFunction(
    () => {
      const main = document.querySelector('main');
      if (!main) return false;
      if (main.querySelector('table')) return true;
      if (main.querySelector('ul > li')) return true;
      return /No customers found/.test(main.textContent || '');
    },
    null,
    { timeout: 30000 }
  );
}

async function gotoCustomers(page: Page, qs = '') {
  await page.goto(`${BASE}/customers${qs}`);
  await expect(page.locator('main h1')).toContainText('Customers', { timeout: 15000 });
  await waitForCustomers(page);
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
 * labels (truncate — the file names and BMR/account/entity cells across every
 * module deliberately use it), and form controls whose typed/ pasted value
 * scrolls inside the field are all skipped. Everything else — a panel, grid
 * or dl that clips a long value — counts.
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
 * D3 long-content probe on the first mobile card (DOM instrumentation,
 * restored afterwards). Injects long values into the card's value slots and
 * reports the worst inner overflow produced, the worst right edge, whether the
 * card grew vertically (i.e. the values WRAPPED rather than being clipped by
 * the container's overflow-hidden boundary) and the document overflow.
 */
async function cardLongProbe(page: Page, values: { sel: string; text: string }[]) {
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
        missing: ['card list'],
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
 * D3 long-content probe on the customer detail page: injects long values into
 * the profile slots (phone value, NID, email, address) and the page title,
 * measures the worst overflow anywhere in <main>, then restores. The title
 * span and every detail <dd> carry break-words; the phone value carries
 * break-all — a wrap, never a clip.
 */
async function detailLongProbe(page: Page, values: { sel: string; text: string }[]) {
  return page.evaluate((vals) => {
    const main = document.querySelector('main');
    const dl = main?.querySelector('dl') as HTMLElement | null;
    const title = main?.querySelector('h1 span') as HTMLElement | null;
    if (!main || !dl) {
      return {
        ok: false as const,
        slots: 0,
        maxInner: 0,
        maxRight: 0,
        vw: innerWidth,
        docOver: 0,
        grew: false,
        missing: ['dl'],
      };
    }
    const hBefore = main.getBoundingClientRect().height;
    const restore: { el: HTMLElement; text: string | null }[] = [];
    const missing: string[] = [];
    for (const v of vals) {
      const el = (v.sel === 'TITLE' ? title : main.querySelector(v.sel)) as HTMLElement | null;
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


test.describe('global customers mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — card representation, parity, overflow, long content, touch targets, errors`, async ({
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
      await gotoCustomers(page);

      // --- D1: mobile meaningfully renders the card list; the desktop table
      // stays hidden below lg (assertions are :visible-scoped so the hidden
      // twin can never satisfy them).
      const cards = page.locator(CARDS);
      expect(await cards.count(), 'mobile card list must render entries').toBeGreaterThanOrEqual(1);
      await expect(page.locator(TABLE), 'desktop table hidden on mobile').toBeHidden();

      // --- Data parity: every meaningful desktop field stays represented on
      // the card (seed-stable first card).
      const first = cards.first();
      const cardText = (await first.innerText()).replace(/\s+/g, ' ');
      expect(cardText, 'first card is the seed-stable customer').toContain(FIRST_CARD_NAME);
      for (const label of ['Phone', 'NID', 'BMRs', 'Created', 'Open']) {
        expect(cardText, `card exposes ${label}`).toMatch(new RegExp(label, 'i'));
      }
      expect(cardText, 'card exposes the status pill').toMatch(/Active/);
      expect(
        await first.locator('span.rounded-full:visible').count(),
        'card renders the StatusPill'
      ).toBeGreaterThanOrEqual(1);
      expect(cardText, 'card exposes the BMR count metadata').toMatch(/\d+\s*\(\d+ active\)/);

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

      // --- D3 long content: an 80-char unbroken token in the name/NID slots
      // and a long phone-like value must wrap inside the card instead of being
      // clipped by the list's overflow-hidden boundary. (BMR-count and date
      // slots are fixed-format server values — a token there is not a
      // realistic value path, so they are deliberately not injected.)
      const probe = await cardLongProbe(page, [
        { sel: ':scope > div:first-of-type a', text: TOKEN_80 },
        { sel: ':scope dl > div:nth-of-type(2) dd', text: TOKEN_80 },
        { sel: ':scope dl > div:nth-of-type(1) dd', text: `+8801${'7'.repeat(20)}` },
      ]);
      expect(probe.ok, 'card exposes long-content slots').toBe(true);
      expect(probe.missing, 'all probed card slots exist').toEqual([]);
      expect(probe.slots, 'three card slots probed').toBe(3);
      expect(probe.maxInner, '80-char token wraps inside the card').toBeLessThanOrEqual(1);
      expect(probe.maxRight, 'token stays inside the viewport').toBeLessThanOrEqual(probe.vw + 1);
      expect(probe.docOver, 'token creates no document overflow').toBeLessThanOrEqual(1);
      expect(probe.grew, 'card grows vertically — values wrap, never clip').toBe(true);

      const spaced = await cardLongProbe(page, [
        { sel: ':scope > div:first-of-type a', text: LONG_NAME_WITH_SPACES },
      ]);
      expect(spaced.ok, 'spaced long name probe runs').toBe(true);
      expect(spaced.maxInner, 'long spaced name causes no overflow').toBeLessThanOrEqual(1);
      expect(spaced.grew, 'long spaced name wraps to more lines').toBe(true);
      expect(spaced.docOver, 'long spaced name causes no document overflow').toBeLessThanOrEqual(1);


      // --- Customers-owned negatives: no action menu, no listbox/select and
      // exactly one search form (asserted explicitly, never skipped).
      expect(await page.locator('main [role="menu"]:visible').count(), 'no Customers menu').toBe(0);
      expect(await page.locator('main [role="listbox"]:visible').count(), 'no Customers listbox').toBe(0);
      expect(
        await page.locator('main [aria-haspopup="listbox"]:visible').count(),
        'no Customers select trigger'
      ).toBe(0);
      expect(await page.locator('main form[role="search"]:visible').count(), 'one search form').toBe(1);

      // --- Search + pagination present and contained (shared primitives are
      // measured, not redesigned — see header).
      await expect(page.locator(SEARCH_INPUT), 'search input visible').toBeVisible();
      const nav = page.locator(PAGINATION);
      await expect(nav, 'pagination visible (61 seeded customers > 50/page)').toBeVisible();
      expect(
        await nav.evaluate((n) => (n as HTMLElement).scrollWidth - (n as HTMLElement).clientWidth),
        'pagination has no inner overflow'
      ).toBeLessThanOrEqual(1);
      await nav.scrollIntoViewIfNeeded();
      expect(await inViewport(nav), 'pagination fits inside the viewport').toBe(true);

      // --- D4 touch bar (Customers-owned controls only — see header).
      const cta = page.locator('main a:visible').filter({ hasText: 'New Customer' }).first();
      expect(await cta.count(), 'page-level New Customer CTA present').toBe(1);
      await cta.scrollIntoViewIfNeeded();
      const ctaBox = await touchBox(cta);
      expect(ctaBox.h, 'New Customer CTA height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(ctaBox.w, 'New Customer CTA width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      expect(await cards.count(), 'enough cards for the touch sample').toBeGreaterThanOrEqual(3);
      for (let i = 0; i < 3; i++) {
        const card = cards.nth(i);
        const title = card.locator('a[href^="/customers/"]:visible').first();
        await title.scrollIntoViewIfNeeded();
        const tBox = await touchBox(title);
        expect(tBox.h, `card ${i} title height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(tBox.w, `card ${i} title width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);

        const open = card.getByRole('link', { name: 'Open', exact: true });
        const oBox = await touchBox(open);
        expect(oBox.h, `card ${i} Open height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(oBox.w, `card ${i} Open width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);

        const remove = card.locator('button[aria-label="Remove customer"]:visible');
        const rBox = await touchBox(remove);
        expect(rBox.h, `card ${i} Remove height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(rBox.w, `card ${i} Remove width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      expect(
        await page.locator(REMOVE_BTNS).count(),
        'ADMIN sees the Remove action'
      ).toBeGreaterThanOrEqual(3);

      // --- Errors.
      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);

      if (w === 320 || w === 390 || w === 440) {
        await page.screenshot({ path: path.join(SHOTS, `customers-list-${w}.png`), fullPage: true });
      }
      await ctx.close();
    });
  }


  // --- D8: search, empty state and pagination at the priority phone widths.
  for (const w of [320, 390, 440]) {
    test(`mobile ${w}px — search filters, empty state and pagination navigate without overflow`, async ({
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
      await gotoCustomers(page);
      await page.locator(SEARCH_INPUT).fill('Rezaul');
      await page.locator(SEARCH_INPUT).press('Enter');
      await page.waitForURL(/q=Rezaul/, { timeout: 15000 });
      await waitForCustomers(page);
      const cards = page.locator(CARDS);
      expect(await cards.count(), 'search narrows to matching customers').toBeGreaterThanOrEqual(1);
      const hitText = (await cards.first().innerText()).replace(/\s+/g, ' ');
      expect(hitText, 'search result matches the query').toContain('Rezaul');
      expect(await docOverflow(page), 'search keeps document overflow at 0').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'search keeps inner overflow at 0').toBeLessThanOrEqual(1);
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'customers-search-390.png'), fullPage: true });
      }

      // Empty state: a no-match query renders the EmptyState, keeps the query
      // in the box and never overflows.
      await gotoCustomers(page, `?q=${NO_MATCH_QUERY}`);
      await expect(page.getByText('No customers found'), 'empty state renders').toBeVisible();
      expect(await cards.count(), 'no cards for a no-match query').toBe(0);
      await expect(page.locator(SEARCH_INPUT), 'query preserved in the search box').toHaveValue(
        NO_MATCH_QUERY
      );
      expect(await docOverflow(page), 'empty state overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'empty state inner overflow').toBeLessThanOrEqual(1);

      // Pagination: Next moves to page 2, page 1 returns, no overflow either way.
      await gotoCustomers(page);
      const nav = page.locator(PAGINATION);
      await expect(nav, 'pagination visible').toBeVisible();
      await nav.getByRole('link', { name: 'Next' }).click();
      await page.waitForURL(/page=2/, { timeout: 15000 });
      await waitForCustomers(page);
      expect(await page.locator(CARDS).count(), 'page 2 renders cards').toBeGreaterThanOrEqual(1);
      await expect(
        page.locator('main nav a[aria-current="page"]:visible'),
        'page 2 marked current'
      ).toHaveText('2');
      expect(await docOverflow(page), 'page 2 overflow').toBeLessThanOrEqual(1);
      await page.locator(PAGINATION).getByRole('link', { name: 'Previous' }).click();
      await page.waitForURL(/page=1|q=&page=1|customers\?q=&page=1/, { timeout: 15000 });
      await waitForCustomers(page);
      await expect(
        page.locator('main nav a[aria-current="page"]:visible'),
        'page 1 marked current again'
      ).toHaveText('1');
      expect(await docOverflow(page), 'back-to-page-1 overflow').toBeLessThanOrEqual(1);

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }


  // --- D5: the Create (New Customer) flow — page-level form, no dialog.
  for (const w of [320, 390]) {
    test(`mobile ${w}px — create form contained, validation, long values, touch, cancel`, async ({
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
      await gotoCustomers(page);

      // Enter through the page CTA so Cancel has real history to return to.
      await page
        .locator('main a:visible')
        .filter({ hasText: 'New Customer' })
        .first()
        .click({ timeout: 15000 });
      await page.waitForURL(/\/customers\/new/, { timeout: 15000 });
      await expect(page.locator('main h1'), 'create page heading').toHaveText('New Customer');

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
      expect(fieldFit.count, 'create form fields render').toBeGreaterThanOrEqual(9);
      expect(fieldFit.offenders, 'every field/button fits the viewport').toEqual([]);

      // Validation: submitting an empty required name never leaves the page and
      // the field reports invalid (no data is created).
      await page.getByRole('button', { name: 'Create Customer' }).last().click();
      await expect(page, 'empty submit does not navigate').toHaveURL(/\/customers\/new/);
      const nameState = await page
        .locator('main input[name="fullName"]')
        .evaluate((el) => ({
          invalid: (el as HTMLInputElement).matches(':invalid'),
          message: (el as HTMLInputElement).validationMessage,
          value: (el as HTMLInputElement).value,
        }));
      expect(nameState.value, 'no name was entered').toBe('');
      expect(nameState.invalid, 'required full name reports invalid').toBe(true);
      expect(nameState.message, 'browser validation message present').not.toBe('');

      // Long values typed for real: 80-char unbroken name, long email-like
      // value and long address must not push any field past the viewport.
      await page.locator('main input[name="fullName"]').fill(TOKEN_80);
      await page.locator('main input[name="email"]').fill(LONG_EMAIL);
      await page.locator('main textarea[name="address"]').fill(LONG_ADDRESS);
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
        await page.screenshot({ path: path.join(SHOTS, 'customers-create-long-320.png'), fullPage: true });
      }

      // --- D4 touch bar: header + footer form actions, the phone-number
      // actions and both phone-row micro controls clear the 44px bar.
      const cancels = page.getByRole('button', { name: 'Cancel' });
      expect(await cancels.count(), 'Cancel renders in the header and the footer').toBe(2);
      for (let i = 0; i < 2; i++) {
        const b = await touchBox(cancels.nth(i));
        expect(b.h, `Cancel ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(b.w, `Cancel ${i} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      const creates = page.getByRole('button', { name: 'Create Customer' });
      expect(await creates.count(), 'Create renders in the header and the footer').toBe(2);
      for (let i = 0; i < 2; i++) {
        const b = await touchBox(creates.nth(i));
        expect(b.h, `Create ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(b.w, `Create ${i} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      const addPhone = page.getByRole('button', { name: 'Add phone number' });
      await expect(addPhone, 'Add phone number visible').toBeVisible();
      const apBox = await touchBox(addPhone);
      expect(apBox.h, 'Add phone number height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(apBox.w, 'Add phone number width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      const primary = page.getByRole('button', { name: 'Primary', exact: true });
      await expect(primary, 'primary-phone toggle visible').toBeVisible();
      const pBox = await touchBox(primary);
      expect(pBox.h, 'Primary toggle height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(pBox.w, 'Primary toggle width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      const removePhone = page.getByRole('button', { name: 'Remove phone 1' });
      await expect(removePhone, 'remove-phone control visible').toBeVisible();
      const rpBox = await touchBox(removePhone);
      expect(rpBox.h, 'Remove phone height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(rpBox.w, 'Remove phone width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      // Cancel returns to the listing without creating anything.
      await cancels.last().click();
      await page.waitForURL(/\/customers$/, { timeout: 15000 });
      await expect(page.locator('main h1'), 'back on the listing').toContainText('Customers');

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }


  // --- Detail + edit/remove dialogs (D2/D3/D4/D5) on the seeded customer that
  // has phones AND documents, so every Customers-owned surface renders.
  for (const w of [320, 390]) {
    test(`mobile ${w}px — detail parity, long content, touch, edit dialog fit + dismissals, remove dialog cancel`, async ({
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
      await page.goto(`${BASE}/customers/${DOCS_CUSTOMER_ID}`);
      await expect(page.locator('main h1'), 'detail heading').toContainText(DOCS_CUSTOMER_NAME, {
        timeout: 15000,
      });

      // --- Parity: the profile fields, the linked BMR card, the documents card
      // and the activity timeline all render.
      const dl = page.locator('main dl');
      await expect(dl, 'customer information card renders').toBeVisible();
      for (const label of ['Phone', 'NID', 'Email', 'Address', 'Created']) {
        await expect(
          page.locator('main dl dt:visible').filter({ hasText: new RegExp(`^${label}$`, 'i') }),
          `profile exposes ${label}`
        ).toHaveCount(1);
      }
      await expect(
        page.locator('main').getByText('BMR accounts', { exact: false }).first(),
        'BMR card renders'
      ).toBeVisible();
      await expect(
        page.locator('main').getByText('Documents', { exact: false }).first(),
        'Documents card renders'
      ).toBeVisible();
      const downloads = page.locator('main a:visible').filter({ hasText: /^Download$/ });
      expect(await downloads.count(), 'fixture customer exposes Download actions').toBeGreaterThanOrEqual(1);

      expect(await docOverflow(page), 'detail document overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'detail inner overflow').toBeLessThanOrEqual(1);

      // --- D3 long content on the detail page: 80-char token in the title,
      // NID and email slots + a long address; the phone value gets a long
      // unbroken number (the slot renders break-all). Everything must wrap.
      const probe = await detailLongProbe(page, [
        { sel: 'TITLE', text: `${TOKEN_80} ${DOCS_CUSTOMER_NAME}` },
        { sel: 'dl > div:nth-of-type(2) dd', text: TOKEN_80 },
        { sel: 'dl > div:nth-of-type(3) dd', text: LONG_EMAIL },
        { sel: 'dl > div:nth-of-type(7) dd', text: LONG_ADDRESS },
        { sel: 'dl > div:nth-of-type(1) dd li p', text: `+8801${'9'.repeat(20)}` },
      ]);
      expect(probe.ok, 'detail exposes long-content slots').toBe(true);
      expect(probe.missing, 'all probed detail slots exist').toEqual([]);
      expect(probe.slots, 'five detail slots probed').toBe(5);
      expect(probe.maxInner, 'long values wrap on the detail page').toBeLessThanOrEqual(1);
      expect(probe.maxRight, 'long values stay inside the viewport').toBeLessThanOrEqual(probe.vw + 1);
      expect(probe.docOver, 'long values cause no document overflow').toBeLessThanOrEqual(1);

      // --- D4 touch bar on Customers-owned detail controls.
      const main = page.locator('main');
      const editBtn = main.getByRole('button', { name: 'Edit', exact: true });
      await expect(editBtn, 'Edit visible (class A)').toBeVisible();
      const eBox = await touchBox(editBtn);
      expect(eBox.h, 'Edit height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(eBox.w, 'Edit width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      const rmBtn = page.locator('main button[aria-label="Remove customer"]:visible');
      await expect(rmBtn, 'Remove visible (class B, ADMIN)').toBeVisible();
      const rBox = await touchBox(rmBtn);
      expect(rBox.h, 'Remove height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(rBox.w, 'Remove width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      const newBmr = main.getByRole('link', { name: 'New BMR' });
      await expect(newBmr, 'New BMR action visible').toBeVisible();
      const nbBox = await touchBox(newBmr);
      expect(nbBox.h, 'New BMR height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(nbBox.w, 'New BMR width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      const addDoc = main.getByRole('button', { name: 'Add document' });
      await expect(addDoc, 'Add document visible (ADMIN)').toBeVisible();
      const adBox = await touchBox(addDoc);
      expect(adBox.h, 'Add document height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(adBox.w, 'Add document width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      await downloads.first().scrollIntoViewIfNeeded();
      const dlBox = await touchBox(downloads.first());
      expect(dlBox.h, 'Download height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(dlBox.w, 'Download width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      // --- Edit dialog: opens from the detail header, stays inside the
      // viewport, its body scrolls rather than clipping, its Customers-owned
      // footer/phone controls clear the 44px bar, and all three dismissals
      // (Escape, overlay click, Cancel) close it without leaving the page.
      await editBtn.click();
      const editDlg = page.locator(EDIT_DLG);
      await expect(editDlg, 'edit dialog opens').toBeVisible();
      await expect(
        editDlg.getByRole('heading', { name: 'Edit customer information' }),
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
      const editAddPhone = editDlg.getByRole('button', { name: 'Add phone', exact: true });
      await expect(editAddPhone, 'edit dialog Add phone visible').toBeVisible();
      const eapBox = await touchBox(editAddPhone);
      expect(eapBox.h, 'edit dialog Add phone height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(eapBox.w, 'edit dialog Add phone width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      const editPrimary = editDlg.getByRole('button', { name: 'Primary', exact: true }).first();
      await expect(editPrimary, 'edit dialog Primary toggle visible').toBeVisible();
      const epBox = await touchBox(editPrimary);
      expect(epBox.h, 'edit dialog Primary toggle height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(epBox.w, 'edit dialog Primary toggle width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      const editRemovePhone = editDlg
        .getByRole('button', { name: 'Remove phone', exact: true })
        .first();
      await expect(editRemovePhone, 'edit dialog Remove phone visible').toBeVisible();
      const erpBox = await touchBox(editRemovePhone);
      expect(erpBox.h, 'edit dialog Remove phone height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(erpBox.w, 'edit dialog Remove phone width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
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
      await expect(main.locator('h1'), 'still on the customer detail page').toContainText(
        DOCS_CUSTOMER_NAME
      );

      // --- Remove dialog: opens, stays inside the viewport, and Cancel
      // dismisses it without removing the customer (nothing destructive runs).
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
      await expect(main.locator('h1'), 'customer still present after Cancel').toContainText(
        DOCS_CUSTOMER_NAME
      );

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);

      if (w === 320 || w === 390) {
        await page.screenshot({
          path: path.join(SHOTS, `customers-detail-${w}.png`),
          fullPage: true,
        });
      }
      await ctx.close();
    });
  }

  // --- Desktop regression: at 1280 the table owns the presentation and the
  // Customers-owned controls keep their original desktop geometry (the mobile
  // 44px minimums must reset from sm/lg up, never leak into desktop density).
  test('desktop 1280px — table geometry preserved, no overflow, desktop density kept', async ({
    browser,
  }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await adminLogin(page);
    await gotoCustomers(page);

    const main = page.locator('main');
    await expect(page.locator(TABLE), 'desktop table visible').toBeVisible();
    await expect(page.locator('main ul.lg\\:hidden'), 'mobile card list hidden at 1280').toBeHidden();
    const rows = page.locator(TABLE_ROWS);
    expect(await rows.count(), 'table renders rows').toBeGreaterThanOrEqual(1);

    expect(await docOverflow(page), 'desktop document overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'desktop inner overflow').toBeLessThanOrEqual(1);

    // Desktop density: the Customers-owned controls keep their original 32/36px
    // heights (the mobile minimums reset from sm/lg up).
    const cta = main.locator('a:visible').filter({ hasText: 'New Customer' }).first();
    expect(await cta.count(), 'desktop CTA present').toBe(1);
    const ctaBox = await touchBox(cta);
    expect(ctaBox.h, 'desktop CTA keeps its 32px density').toBeLessThanOrEqual(36);

    const firstRow = rows.first();
    const open = firstRow.getByRole('link', { name: 'Open', exact: true });
    const openBox = await touchBox(open);
    expect(openBox.h, 'desktop Open link keeps its 36px density').toBeLessThanOrEqual(40);

    const remove = firstRow.locator('button[aria-label="Remove customer"]:visible');
    await expect(remove, 'desktop Remove action visible').toBeVisible();
    const removeBox = await touchBox(remove);
    expect(removeBox.h, 'desktop Remove keeps its icon height').toBeLessThanOrEqual(40);
    expect(removeBox.w, 'desktop Remove keeps its icon width').toBeLessThanOrEqual(40);

    await page.screenshot({ path: path.join(SHOTS, 'customers-list-1280.png'), fullPage: true });

    expect(errs.consoleErrors, 'desktop console errors').toEqual([]);
    expect(errs.pageErrors, 'desktop page errors').toEqual([]);
    await ctx.close();
  });

  // --- STAFF (non-destructive role): the listing and detail render, but no
  // Remove control and no ADMIN-only document entry point ever appear.
  for (const w of [390]) {
    test(`mobile ${w}px — STAFF sees no destructive or admin-only controls`, async ({
      browser,
    }) => {
      test.setTimeout(120000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await staffLogin(page);
      await gotoCustomers(page);

      const main = page.locator('main');
      expect(await page.locator(CARDS).count(), 'STAFF sees the card list').toBeGreaterThanOrEqual(1);
      expect(
        await page.locator(REMOVE_BTNS).count(),
        'STAFF sees no Remove customer action on the listing'
      ).toBe(0);
      expect(await docOverflow(page), 'STAFF listing overflow').toBeLessThanOrEqual(1);

      await page.goto(`${BASE}/customers/${DOCS_CUSTOMER_ID}`);
      await expect(main.locator('h1'), 'STAFF detail heading').toContainText(DOCS_CUSTOMER_NAME, {
        timeout: 15000,
      });
      expect(
        await page.locator('main button[aria-label="Remove customer"]:visible').count(),
        'STAFF sees no Remove customer action on the detail'
      ).toBe(0);
      expect(
        await main.getByRole('button', { name: 'Add document' }).count(),
        'STAFF sees no Add document entry point'
      ).toBe(0);
      expect(await main.locator('dl').count(), 'STAFF still sees customer information').toBe(1);
      expect(await docOverflow(page), 'STAFF detail overflow').toBeLessThanOrEqual(1);

      expect(errs.consoleErrors, `STAFF console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `STAFF page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }

  // --- Tablet regression (768px, still below lg): the card list still owns
  // the presentation, wraps every 80-char probe, stays overflow-free and keeps
  // every Customers-owned control on the 44px bar.
  test('tablet 768px — card ownership, containment, long content, touch, errors', async ({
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
    await gotoCustomers(page);

    const cards = page.locator(CARDS);
    expect(await cards.count(), 'tablet renders the mobile card list').toBeGreaterThanOrEqual(1);
    await expect(page.locator(TABLE), 'desktop table hidden on the tablet').toBeHidden();
    expect(await docOverflow(page), 'tablet document overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'tablet hidden inner overflow').toBeLessThanOrEqual(1);

    const probe = await cardLongProbe(page, [
      { sel: ':scope > div:first-of-type a', text: TOKEN_80 },
      { sel: ':scope dl > div:nth-of-type(2) dd', text: TOKEN_80 },
      { sel: ':scope dl > div:nth-of-type(1) dd', text: `+8801${'7'.repeat(20)}` },
    ]);
    expect(probe.ok, 'tablet card exposes long-content slots').toBe(true);
    expect(probe.missing, 'all probed tablet slots exist').toEqual([]);
    expect(probe.slots, 'three tablet slots probed').toBe(3);
    expect(probe.maxInner, 'tablet token wraps on the tablet').toBeLessThanOrEqual(1);
    expect(probe.maxRight, 'tablet token stays inside the viewport').toBeLessThanOrEqual(probe.vw + 1);
    expect(probe.docOver, 'tablet token creates no document overflow').toBeLessThanOrEqual(1);
    expect(probe.grew, 'tablet card grows vertically — values wrap, never clip').toBe(true);

    const first = cards.first();
    const title = first.locator('a[href^="/customers/"]:visible').first();
    await title.scrollIntoViewIfNeeded();
    const tBox = await touchBox(title);
    expect(tBox.h, 'tablet title height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
    expect(tBox.w, 'tablet title width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

    const open = first.getByRole('link', { name: 'Open', exact: true });
    const oBox = await touchBox(open);
    expect(oBox.h, 'tablet Open height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
    expect(oBox.w, 'tablet Open width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

    const remove = first.locator('button[aria-label="Remove customer"]:visible');
    const rBox = await touchBox(remove);
    expect(rBox.h, 'tablet Remove height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
    expect(rBox.w, 'tablet Remove width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

    await page.screenshot({ path: path.join(SHOTS, 'customers-list-768.png'), fullPage: true });

    expect(errs.consoleErrors, 'tablet console errors').toEqual([]);
    expect(errs.pageErrors, 'tablet page errors').toEqual([]);
    await ctx.close();
  });
});



