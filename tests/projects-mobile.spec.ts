import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'projects-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix (the card grid owns every width below md).
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;

// Meridian mobile touch bar (44px), applied to Projects-owned actionable
// controls only. Live pre-fix probes (320/390, STAFF listing + detail):
//   New Project CTA            101x32 -> min-h-11 sm:min-h-0
//   card Open links             61x32 -> min-h-11 sm:min-h-0
//   card View plots links       91x32 -> min-h-11 sm:min-h-0
//   card/detail Edit            53x32 -> min-h-11 sm:min-h-0 (ProjectEditButton)
//   card/detail Remove (danger)  h-8  -> buttonClassName min-h-11 sm:min-h-0
//                                        (ProjectRemoveButton wrapper only)
//   sheet Cancel/Save/Create    70/58x36 -> min-h-11 sm:min-h-0 (ProjectSheet footer)
//   Status trigger / option rows 44px already (h-11 / min-h-[44px]) — asserted, not changed
//   dialog Close 44x44 already — asserted, not changed
// Shared primitives are deliberately NOT held to the bar (measured for
// visibility/containment only, per the sibling suites): the plots-table Open
// link (desktop-table pattern, reachable through the intentional
// overflow-x-auto scroller), PageHeader Back link, StatusPill, Money, and the
// ConfirmDialog footer pair (their own suites own them).
const TOUCH = 44;

// Representative unbroken token: the 80-char class every sibling audit used to
// prove hidden inner overflow.
const TOKEN_80 = 'X'.repeat(80);
const LONG_NAME_SPACED =
  'Green Valley Residency Extension Block Seven Riverside Enclave Garden City Purbachal Dhaka Bangladesh '.repeat(2).trim();
const LONG_LOCATION_SPACED =
  'Plot 12 Road 7 Block C Bashundhara Residential Area Dhaka North '.repeat(3).trim();

/**
 * Global /projects rendering model (live-probed, STAFF + ADMIN):
 *  - /projects: a server page rendering a card grid (grid-cols-1 below md,
 *    md:grid-cols-2 from md up). There is NO desktop table, NO search, NO
 *    filter, NO pagination, NO select/listbox and NO action menu anywhere on
 *    the listing — every negative below is asserted explicitly, never skipped.
 *  - /projects/[id]: PageHeader (name/location) + a "Project information" dl
 *    card (Name/Location/Status/Created) + a "Plots (n)" card holding either
 *    an EmptyState or a 4-column table (Plot/Price/Status/Open) inside an
 *    intentional overflow-x-auto scroller.
 *  - Projects owns no phase management: the data model (name/location/status
 *    only) and the UI expose no phase surface — the phase negative is
 *    asserted explicitly, never skipped.
 *  - Projects-owned interactions: New Project (dialog), Edit (dialog),
 *    Remove (confirm dialog, ADMIN-only, ACTIVE only), View plots (link),
 *    Open (link), and the Status dropdown inside the sheet.
 * Selectors are scoped to <main> + :visible so hidden responsive twins (none
 * exist today) could never satisfy a mobile assertion.
 */
const CARDS = 'main div.grid > div:has(h2):visible';
const LISTING_TABLE = 'main table:visible';
const SEARCH_FORM = 'main form[role="search"]:visible';
const LISTING_MENU = 'main [role="menu"]:visible';
const LISTING_LISTBOX = 'main [role="listbox"]:visible';
const LISTING_SELECT = 'main [aria-haspopup="listbox"]:visible';
const LISTING_NAV = 'main nav:visible';
const EDIT_DLG = '[role="dialog"]:has(h3:text-is("Edit project"))';
const CREATE_DLG = '[role="dialog"]:has(h3:text-is("New project"))';
const REMOVE_DLG = '[role="dialog"]:has(h3:text-is("Remove this project?"))';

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

/** ADMIN (MFA) — sees New/Edit/Remove. */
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

/** STAFF (no MFA) — normal actions, no Remove. */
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
      if (main.querySelector('div.grid > div h2')) return true;
      return /No projects/.test(main.textContent || '');
    },
    null,
    { timeout: 30000 }
  );
}

async function gotoProjects(page: Page) {
  await page.goto(`${BASE}/projects`);
  await expect(page.locator('main h1')).toContainText('Projects', { timeout: 15000 });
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
 * intentionally scrollable (overflow-x auto/scroll — the detail plots table
 * wrapper), single-line ellipsis labels (truncate) and form controls whose
 * typed/pasted value scrolls inside the field are all skipped. Everything
 * else — a card, header or dl that clips a long value — counts.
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
 * D3 long-content probe on the first listing card (DOM instrumentation,
 * restored afterwards). Injects values into the card title (h2) and the
 * location slot and reports the worst hidden inner overflow produced, the
 * worst right edge, whether the card grew vertically (values WRAP rather
 * than clip) and the document overflow.
 */
async function cardLongProbe(page: Page, values: { sel: string; text: string }[]) {
  return page.evaluate((vals) => {
    const card = document.querySelector('main div.grid > div:has(h2)') as HTMLElement | null;
    if (!card) {
      return {
        ok: false as const,
        slots: 0,
        maxInner: 0,
        maxRight: 0,
        vw: innerWidth,
        docOver: 0,
        grew: false,
        missing: ['project card'],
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
      // Preserve Projects-owned wrapping spans: inject into the deepest text
      // container so the probe exercises the real render path (assigning
      // textContent to the outer slot would destroy the span under test).
      const target = (el.querySelector('span') ?? el) as HTMLElement;
      restore.push({ el: target, text: target.textContent });
      target.textContent = v.text;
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
 * D3 long-content probe on the project detail page (DOM instrumentation,
 * restored afterwards): 80-char token in the header title, the header
 * subtitle and the Name/Location dl slots. The title/subtitle spans carry
 * break-words and every text <dd> carries min-w-0 + break-words — a wrap,
 * never a clip.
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
      // Preserve Projects-owned wrapping spans (see cardLongProbe): inject
      // into the deepest text container so the probe exercises the real
      // render path with the fix, and the bare slot without it.
      const target = (el.querySelector('span') ?? el) as HTMLElement;
      restore.push({ el: target, text: target.textContent });
      target.textContent = v.text;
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
    // The plots table lives inside an intentional overflow-x-auto scroller:
    // its cells may paint past the viewport edge while remaining reachable
    // by scroll, so they are excluded from the right-edge check (document
    // overflow and hidden inner overflow are still asserted separately).
    const tableWrap = main.querySelector('div.overflow-x-auto');
    for (const n of [main, ...main.querySelectorAll('*')]) {
      const html = n as HTMLElement;
      maxInner = Math.max(maxInner, hidden(html));
      if (!tableWrap || !tableWrap.contains(html) || html === tableWrap) {
        maxRight = Math.max(maxRight, Math.round(html.getBoundingClientRect().right));
      }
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

/** First project href (live-resolved so no test depends on seed order). */
async function firstProjectHref(page: Page): Promise<string> {
  await gotoProjects(page);
  const href = await page
    .locator('main a:visible')
    .filter({ hasText: 'Open' })
    .first()
    .getAttribute('href');
  expect(href, 'listing exposes a project link').toMatch(/^\/projects\//);
  return href as string;
}

test.describe('global projects mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — card representation, parity, overflow, long content, touch, errors`, async ({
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
      await gotoProjects(page);

      // --- Listing owns a card grid on mobile: no desktop table exists for
      // this module (nothing to lose), and project cards render.
      const cards = page.locator(CARDS);
      expect(await cards.count(), 'listing renders project cards').toBeGreaterThanOrEqual(1);
      expect(await page.locator(LISTING_TABLE).count(), 'no table on the listing').toBe(0);

      // --- Data parity: every meaningful listing field stays represented on
      // the card (name, location, status, plot counts, all actions).
      const first = cards.first();
      const cardText = (await first.innerText()).replace(/\s+/g, ' ');
      expect(cardText, 'card exposes the project name').not.toBe('');
      for (const label of ['Plots', 'Available', 'Booked', 'Sold', 'Open', 'View plots', 'Edit']) {
        expect(cardText, `card exposes ${label}`).toMatch(new RegExp(label, 'i'));
      }
      expect(
        await first.locator('span.rounded-full:visible').count(),
        'card renders the StatusPill'
      ).toBeGreaterThanOrEqual(1);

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

      // --- D3 long content: an 80-char unbroken token in the title slot and
      // a long spaced location must wrap inside the card (pre-fix: the title
      // token was contained by h2 break-words, but the location slot had no
      // wrapping and forced its min-w-0 container 432px wide at 320px).
      const probe = await cardLongProbe(page, [
        { sel: 'h2', text: TOKEN_80 },
        { sel: 'div.min-w-0 > p', text: LONG_LOCATION_SPACED },
      ]);
      expect(probe.ok, 'card exposes long-content slots').toBe(true);
      expect(probe.missing, 'all probed card slots exist').toEqual([]);
      expect(probe.slots, 'two card slots probed').toBe(2);
      expect(probe.maxInner, 'long values wrap inside the card').toBeLessThanOrEqual(1);
      expect(probe.maxRight, 'values stay inside the viewport').toBeLessThanOrEqual(probe.vw + 1);
      expect(probe.docOver, 'values create no document overflow').toBeLessThanOrEqual(1);
      expect(probe.grew, 'card grows vertically — values wrap, never clip').toBe(true);

      // The proven defect slot: the unbroken token directly in the location
      // value must also wrap (pre-fix: 432px hidden inner overflow at 320px).
      const tokenProbe = await cardLongProbe(page, [
        { sel: 'h2', text: LONG_NAME_SPACED },
        { sel: 'div.min-w-0 > p', text: TOKEN_80 },
      ]);
      expect(tokenProbe.ok, 'token probe runs').toBe(true);
      expect(tokenProbe.missing, 'all probed token slots exist').toEqual([]);
      expect(tokenProbe.slots, 'two token slots probed').toBe(2);
      expect(tokenProbe.maxInner, '80-char token wraps in the location slot').toBeLessThanOrEqual(1);
      expect(tokenProbe.maxRight, 'token stays inside the viewport').toBeLessThanOrEqual(
        tokenProbe.vw + 1
      );
      expect(tokenProbe.docOver, 'token creates no document overflow').toBeLessThanOrEqual(1);
      expect(tokenProbe.grew, 'card grows vertically for the token').toBe(true);

      // --- Projects-owned negatives (asserted explicitly, never skipped):
      // no action menu, no listing select/listbox, no search, no pagination,
      // and no phase surface (the model and the UI expose no phases).
      expect(await page.locator(LISTING_MENU).count(), 'no Projects menu').toBe(0);
      expect(
        await page.locator('main [aria-haspopup="menu"]:visible').count(),
        'no Projects menu trigger'
      ).toBe(0);
      expect(await page.locator(LISTING_LISTBOX).count(), 'no listing listbox').toBe(0);
      expect(await page.locator(LISTING_SELECT).count(), 'no listing select trigger').toBe(0);
      expect(await page.locator(SEARCH_FORM).count(), 'no listing search form').toBe(0);
      expect(await page.locator(LISTING_NAV).count(), 'no listing pagination').toBe(0);
      expect(
        await page
          .locator('main a:visible, main button:visible')
          .filter({ hasText: /^(Add phase|Edit phase|New phase)$/ })
          .count(),
        'no phase action exists'
      ).toBe(0);
      expect(
        await page.locator('main a[href*="/phases"]:visible').count(),
        'no phase link exists'
      ).toBe(0);

      // --- D4 touch bar (Projects-owned controls only — see header).
      const cta = page.locator('main button:visible').filter({ hasText: 'New Project' }).first();
      expect(await cta.count(), 'page-level New Project CTA present').toBe(1);
      await cta.scrollIntoViewIfNeeded();
      const ctaBox = await touchBox(cta);
      expect(ctaBox.h, 'New Project CTA height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(ctaBox.w, 'New Project CTA width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      expect(await cards.count(), 'enough cards for the touch sample').toBeGreaterThanOrEqual(3);
      for (let i = 0; i < 3; i++) {
        const card = cards.nth(i);
        for (const name of ['Open', 'View plots', 'Edit']) {
          const control =
            name === 'Edit'
              ? card.getByRole('button', { name: 'Edit', exact: true })
              : card.getByRole('link', { name, exact: true });
          await control.scrollIntoViewIfNeeded();
          const box = await touchBox(control);
          expect(box.h, `card ${i} ${name} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
          expect(box.w, `card ${i} ${name} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        }
      }
      const removes = page.locator('main').getByRole('button', { name: 'Remove', exact: true });
      expect(await removes.count(), 'ADMIN sees Remove actions (ACTIVE projects)').toBeGreaterThanOrEqual(
        1
      );
      await removes.first().scrollIntoViewIfNeeded();
      const rmBox = await touchBox(removes.first());
      expect(rmBox.h, 'Remove height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(rmBox.w, 'Remove width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      // --- Errors.
      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);

      if (w === 320 || w === 390 || w === 440) {
        await page.screenshot({ path: path.join(SHOTS, `projects-list-${w}.png`), fullPage: true });
      }
      await ctx.close();
    });
  }

  // --- D5/D6: the Create (New Project) sheet — viewport containment, field
  // fit, validation, dropdown behavior, long values, touch, dismissals.
  // Nothing is submitted with valid data, so no record is ever created.
  for (const w of [320, 390]) {
    test(`mobile ${w}px — create sheet contained, validation, dropdown, long values, touch, dismissals`, async ({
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
      await gotoProjects(page);

      await page
        .locator('main button:visible')
        .filter({ hasText: 'New Project' })
        .first()
        .click({ timeout: 15000 });
      const dlg = page.locator(CREATE_DLG);
      await expect(dlg, 'create sheet opens').toBeVisible({ timeout: 15000 });
      await expect(
        dlg.getByRole('heading', { name: 'New project' }),
        'create sheet titled'
      ).toBeVisible();

      // --- D5 containment: panel inside the viewport, no horizontal overflow,
      // no document overflow, body scrolls internally, footer reachable.
      const panel = dlg.locator('.sheet-panel');
      expect(await inViewport(panel), 'create panel inside the viewport').toBe(true);
      expect(
        await panel.evaluate((n) => (n as HTMLElement).scrollWidth - (n as HTMLElement).clientWidth),
        'create panel has no horizontal overflow'
      ).toBeLessThanOrEqual(1);
      expect(await docOverflow(page), 'create sheet causes no document overflow').toBeLessThanOrEqual(1);

      const body = dlg.locator('div.min-h-0.flex-1.overflow-y-auto').first();
      await expect(body, 'sheet body scroll region present').toBeVisible();
      expect(
        await body.evaluate((n) => (n as HTMLElement).scrollHeight >= (n as HTMLElement).clientHeight),
        'sheet body is internally scrollable, never clipped'
      ).toBe(true);

      const fieldFit = await dlg.evaluate((root) => {
        const vw = window.innerWidth;
        const els = [...root.querySelectorAll('input:not([type="hidden"]), button')];
        const offenders = els
          .filter((el) => {
            const r = (el as HTMLElement).getBoundingClientRect();
            return r.width > 0 && (r.right > vw + 1 || r.left < -1);
          })
          .map(
            (el) =>
              (el as HTMLInputElement).name ||
              (el as HTMLElement).textContent?.trim().slice(0, 20) ||
              'el'
          );
        return { offenders, count: els.length };
      });
      expect(fieldFit.count, 'sheet fields render').toBeGreaterThanOrEqual(4);
      expect(fieldFit.offenders, 'every field/button fits the viewport').toEqual([]);

      // --- Validation: submitting the empty form never leaves the page (no
      // record is created — the required name blocks submit natively).
      await dlg.getByRole('button', { name: 'Create', exact: true }).click();
      await expect(dlg, 'empty submit keeps the sheet open').toBeVisible({ timeout: 5000 });
      await expect(page, 'empty submit does not navigate').toHaveURL(/\/projects$/);
      const nameState = await dlg
        .locator('input[name="name"]')
        .evaluate((el) => ({
          invalid: (el as HTMLInputElement).matches(':invalid'),
          message: (el as HTMLInputElement).validationMessage,
          value: (el as HTMLInputElement).value,
        }));
      expect(nameState.value, 'no name was entered').toBe('');
      expect(nameState.invalid, 'required name reports invalid').toBe(true);
      expect(nameState.message, 'browser validation message present').not.toBe('');

      // --- D6 dropdown: the Projects-owned Status select opens inside the
      // viewport, selects, and dismisses via Escape and outside press.
      const trigger = dlg.getByRole('button', { name: 'Status', exact: true });
      await expect(trigger, 'status select trigger visible').toBeVisible();
      const triggerBox = await touchBox(trigger);
      expect(triggerBox.h, 'select trigger height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      await trigger.click();
      const listbox = page.locator('[role="listbox"][aria-label="Status options"]:visible');
      await expect(listbox, 'status listbox opens').toBeVisible();
      expect(await inViewport(listbox), 'listbox inside the viewport').toBe(true);
      expect(
        await listbox.evaluate((n) => (n as HTMLElement).scrollWidth - (n as HTMLElement).clientWidth),
        'listbox has no horizontal overflow'
      ).toBeLessThanOrEqual(1);
      const options = listbox.getByRole('option');
      expect(await options.count(), 'status options render').toBeGreaterThanOrEqual(2);
      const optionBox = await touchBox(options.first());
      expect(optionBox.h, 'option row height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      await options.filter({ hasText: 'ARCHIVED' }).first().click();
      await expect(listbox, 'selection closes the listbox').toBeHidden({ timeout: 5000 });
      await expect(trigger, 'trigger shows the selection').toContainText('ARCHIVED');
      // Restore the default without submitting (Cancel discards everything).
      await trigger.click();
      await expect(listbox, 'listbox reopens').toBeVisible();
      await listbox.getByRole('option').filter({ hasText: 'ACTIVE' }).first().click();
      await expect(trigger, 'trigger restored to ACTIVE').toContainText('ACTIVE');

      // Escape dismissal.
      await trigger.click();
      await expect(listbox, 'listbox reopens for Escape').toBeVisible();
      await page.keyboard.press('Escape');
      await expect(listbox, 'Escape closes the listbox').toBeHidden({ timeout: 5000 });
      await expect(dlg, 'sheet stays open after listbox Escape').toBeVisible();

      // Outside-press dismissal.
      await trigger.click();
      await expect(listbox, 'listbox reopens for outside press').toBeVisible();
      await dlg.getByRole('heading', { name: 'New project' }).click();
      await expect(listbox, 'outside press closes the listbox').toBeHidden({ timeout: 5000 });

      // --- Long values typed for real: 80-char unbroken name + long location
      // must not push any field past the viewport.
      await dlg.locator('input[name="name"]').fill(TOKEN_80);
      await dlg.locator('input[name="location"]').fill(LONG_LOCATION_SPACED);
      expect(await docOverflow(page), 'long values create no document overflow').toBeLessThanOrEqual(1);
      expect(
        await innerOverflow(page, 'main *:not(input):not(textarea):not(select)'),
        'long values create no layout inner overflow'
      ).toBeLessThanOrEqual(1);
      const stillFits = await dlg.evaluate((root) => {
        const vw = window.innerWidth;
        const els = [...root.querySelectorAll('input:not([type="hidden"])')];
        return els.every((el) => {
          const r = (el as HTMLElement).getBoundingClientRect();
          return r.width === 0 || (r.right <= vw + 1 && r.left >= -1);
        });
      });
      expect(stillFits, 'long-value fields stay inside the viewport').toBe(true);
      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'projects-create-long-320.png') });
      }

      // --- D4 touch bar: the Projects-owned footer actions clear 44px, and
      // the shared 44px Close is measured (not changed).
      for (const name of ['Cancel', 'Create']) {
        const b = dlg.getByRole('button', { name, exact: true });
        await expect(b, `create sheet ${name} visible`).toBeVisible();
        const box = await touchBox(b);
        expect(box.h, `create sheet ${name} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `create sheet ${name} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      const close = dlg.getByRole('button', { name: 'Close', exact: true });
      const closeBox = await touchBox(close);
      expect(closeBox.h, 'dialog Close height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(closeBox.w, 'dialog Close width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'projects-create-dialog-390.png') });
      }

      // --- Dismissals: Escape, overlay click, Cancel — all without creating
      // anything (valid data is never submitted).
      await page.keyboard.press('Escape');
      await expect(dlg, 'Escape closes the create sheet').toBeHidden({ timeout: 10000 });

      await page
        .locator('main button:visible')
        .filter({ hasText: 'New Project' })
        .first()
        .click({ timeout: 15000 });
      await expect(dlg, 'create sheet reopens').toBeVisible({ timeout: 15000 });
      await dlg.click({ position: { x: 2, y: 2 } });
      await expect(dlg, 'overlay click closes the create sheet').toBeHidden({ timeout: 10000 });

      await page
        .locator('main button:visible')
        .filter({ hasText: 'New Project' })
        .first()
        .click({ timeout: 15000 });
      await expect(dlg, 'create sheet reopens for Cancel').toBeVisible({ timeout: 15000 });
      await dlg.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dlg, 'Cancel closes the create sheet').toBeHidden({ timeout: 10000 });
      await expect(page.locator('main h1'), 'still on the listing').toContainText('Projects');

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }

  // --- Detail + edit sheet (D2/D3/D4/D5/D8) on the live-resolved first
  // project, which carries plots, so every detail surface renders.
  for (const w of [320, 390]) {
    test(`mobile ${w}px — detail parity, long content, touch, edit sheet fit + dismissals`, async ({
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
      const href = await firstProjectHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1').first(), 'detail heading').not.toBeEmpty({
        timeout: 15000,
      });

      // --- Parity: the four project KVs, the plots surface and the linked
      // records all render.
      const dl = page.locator('main dl').first();
      await expect(dl, 'project information renders').toBeVisible();
      for (const label of ['Name', 'Location', 'Status', 'Created']) {
        await expect(
          page.locator('main dl dt:visible').filter({ hasText: new RegExp(`^${label}$`, 'i') }),
          `detail exposes ${label}`
        ).toHaveCount(1);
      }
      await expect(
        page.locator('main').getByText(/^Plots \(\d+\)/).first(),
        'plots card renders'
      ).toBeVisible();
      const hasTable = (await page.locator('main table:visible').count()) > 0;
      if (hasTable) {
        for (const label of ['Plot', 'Price', 'Status']) {
          await expect(
            page.locator('main table th:visible').filter({ hasText: new RegExp(label, 'i') }),
            `plots table exposes ${label}`
          ).toHaveCount(1);
        }
        await expect(
          page.locator('main table a[href^="/properties/"]:visible').first(),
          'plots link out to properties'
        ).toBeVisible();
      } else {
        await expect(
          page.locator('main').getByText('No plots yet'),
          'empty plots state renders'
        ).toBeVisible();
      }

      expect(await docOverflow(page), 'detail document overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'detail inner overflow').toBeLessThanOrEqual(1);

      // --- D3 long content on the detail page (pre-fix: an 80-char token in
      // the title overflowed 1339px at 320px with content painted past the
      // viewport; the dl value cells had no wrapping either).
      const probe = await detailLongProbe(page, [
        { sel: 'h1', text: TOKEN_80 },
        { sel: 'h1 + p', text: TOKEN_80 },
        { sel: 'dl > div:nth-of-type(1) dd', text: LONG_NAME_SPACED },
        { sel: 'dl > div:nth-of-type(2) dd', text: TOKEN_80 },
      ]);
      expect(probe.ok, 'detail exposes long-content slots').toBe(true);
      expect(probe.missing, 'all probed detail slots exist').toEqual([]);
      expect(probe.slots, 'four detail slots probed').toBe(4);
      expect(probe.maxInner, 'long values wrap on the detail page').toBeLessThanOrEqual(1);
      expect(probe.maxRight, 'long values stay inside the viewport').toBeLessThanOrEqual(
        probe.vw + 1
      );
      expect(probe.docOver, 'long values cause no document overflow').toBeLessThanOrEqual(1);
      expect(probe.grew, 'detail grows vertically — values wrap, never clip').toBe(true);

      // --- The plots table stays reachable through its intentional scroller:
      // no document overflow is created by the table, and its wrapper (not
      // the document) owns any horizontal range.
      if (hasTable) {
        const tableGeom = await page.evaluate(() => {
          const tbl = document.querySelector('main table') as HTMLElement | null;
          const wrap = tbl?.parentElement as HTMLElement | null;
          if (!tbl || !wrap) return null;
          const st = getComputedStyle(wrap);
          return {
            wrapScrolls: st.overflowX === 'auto' || st.overflowX === 'scroll',
            docOver: Math.max(
              0,
              document.documentElement.scrollWidth - document.documentElement.clientWidth
            ),
          };
        });
        expect(tableGeom, 'plots table geometry readable').not.toBeNull();
        expect(tableGeom?.wrapScrolls, 'plots table wrapper scrolls internally').toBe(true);
        expect(tableGeom?.docOver, 'plots table creates no document overflow').toBeLessThanOrEqual(1);
      }

      // --- D4 touch bar on the Projects-owned detail controls.
      const editBtn = page.locator('main').getByRole('button', { name: 'Edit', exact: true });
      await expect(editBtn, 'Edit visible').toBeVisible();
      const eBox = await touchBox(editBtn);
      expect(eBox.h, 'Edit height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(eBox.w, 'Edit width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      // --- Edit sheet: opens from the detail header, stays inside the
      // viewport, its body scrolls rather than clipping, its Projects-owned
      // footer actions clear the 44px bar, and all three dismissals (Escape,
      // overlay click, Cancel) close it. Nothing is submitted, so no record
      // is mutated.
      await editBtn.click({ timeout: 15000 });
      const editDlg = page.locator(EDIT_DLG);
      await expect(editDlg, 'edit sheet opens').toBeVisible({ timeout: 15000 });
      await expect(
        editDlg.getByRole('heading', { name: 'Edit project' }),
        'edit sheet titled'
      ).toBeVisible();
      const editPanel = editDlg.locator('.sheet-panel');
      expect(await inViewport(editPanel), 'edit panel inside the viewport').toBe(true);
      expect(
        await editPanel.evaluate(
          (n) => (n as HTMLElement).scrollWidth - (n as HTMLElement).clientWidth
        ),
        'edit panel has no horizontal overflow'
      ).toBeLessThanOrEqual(1);
      expect(await docOverflow(page), 'edit sheet causes no document overflow').toBeLessThanOrEqual(1);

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
        await expect(b, `edit sheet ${name} visible`).toBeVisible();
        const box = await touchBox(b);
        expect(box.h, `edit sheet ${name} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `edit sheet ${name} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      if (w === 390) {
        await page.screenshot({ path: path.join(SHOTS, 'projects-edit-dialog-390.png') });
      }
      // Dismissal 1 — Escape.
      await page.keyboard.press('Escape');
      await expect(editDlg, 'Escape closes the edit sheet').toBeHidden({ timeout: 10000 });

      // Dismissal 2 — clicking the overlay outside the panel.
      await editBtn.click({ timeout: 15000 });
      await expect(editDlg, 'edit sheet reopens').toBeVisible({ timeout: 15000 });
      await editDlg.click({ position: { x: 2, y: 2 } });
      await expect(editDlg, 'overlay click closes the edit sheet').toBeHidden({ timeout: 10000 });

      // Dismissal 3 — the Cancel button.
      await editBtn.click({ timeout: 15000 });
      await expect(editDlg, 'edit sheet reopens for Cancel').toBeVisible({ timeout: 15000 });
      await editDlg.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(editDlg, 'Cancel closes the edit sheet').toBeHidden({ timeout: 10000 });
      await expect(page.locator('main h1').first(), 'still on the detail page').not.toBeEmpty();

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);

      await page.screenshot({ path: path.join(SHOTS, `projects-detail-${w}.png`), fullPage: true });
      await ctx.close();
    });
  }

  // --- Remove dialog on the live-resolved first project: opens, stays
  // contained, and Cancel dismisses it without removing anything (nothing
  // destructive runs).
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
      const href = await firstProjectHref(page);
      await page.goto(BASE + href);
      await expect(page.locator('main h1').first(), 'detail heading').not.toBeEmpty({
        timeout: 15000,
      });

      const rmBtn = page.locator('main').getByRole('button', { name: 'Remove', exact: true });
      await expect(rmBtn, 'Remove visible on an ACTIVE project (ADMIN)').toBeVisible();
      const rBox = await touchBox(rmBtn);
      expect(rBox.h, 'Remove height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(rBox.w, 'Remove width ≥ 44').toBeGreaterThanOrEqual(TOUCH);

      await rmBtn.click({ timeout: 15000 });
      const removeDlg = page.locator(REMOVE_DLG);
      await expect(removeDlg, 'remove dialog opens').toBeVisible({ timeout: 15000 });
      const removePanel = removeDlg.locator('.sheet-panel');
      expect(await inViewport(removePanel), 'remove panel inside the viewport').toBe(true);
      expect(await docOverflow(page), 'remove dialog causes no document overflow').toBeLessThanOrEqual(1);
      await expect(
        removeDlg.getByRole('button', { name: 'Cancel', exact: true }),
        'remove dialog Cancel visible'
      ).toBeVisible();
      await removeDlg.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(removeDlg, 'remove dialog Cancel dismisses it').toBeHidden({ timeout: 10000 });
      await expect(page.locator('main h1').first(), 'project still present after Cancel').not.toBeEmpty();

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }

  // --- Desktop regression: at 1280 the card grid owns the presentation in
  // two columns and the Projects-owned controls keep their original desktop
  // geometry (the mobile 44px minimums reset from sm up, never leak into
  // desktop density).
  test('desktop 1280px — grid geometry preserved, no overflow, desktop density kept', async ({
    browser,
  }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await adminLogin(page);
    await gotoProjects(page);

    const cards = page.locator(CARDS);
    expect(await cards.count(), 'desktop renders project cards').toBeGreaterThanOrEqual(1);
    expect(await page.locator(LISTING_TABLE).count(), 'no table at desktop either').toBe(0);

    // Two-column grid: the first two cards share a row.
    const cols = await page.evaluate(() => {
      const grids = [...document.querySelectorAll('main div.grid')];
      const grid = grids.find((g) => g.querySelector(':scope > div h2')) as HTMLElement | null;
      const items = grid ? [...grid.querySelectorAll(':scope > div')] : [];
      if (items.length < 2) return { count: items.length, sameRow: false };
      const a = (items[0] as HTMLElement).getBoundingClientRect();
      const b = (items[1] as HTMLElement).getBoundingClientRect();
      return { count: items.length, sameRow: Math.abs(a.top - b.top) < 2 };
    });
    expect(cols.count, 'desktop grid has cards').toBeGreaterThanOrEqual(2);
    expect(cols.sameRow, 'desktop grid lays out two columns').toBe(true);

    expect(await docOverflow(page), 'desktop document overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'desktop inner overflow').toBeLessThanOrEqual(1);

    // Desktop density: the Projects-owned controls keep their original 32px
    // heights (the mobile minimums reset from sm up).
    const cta = page.locator('main button:visible').filter({ hasText: 'New Project' }).first();
    expect(await cta.count(), 'desktop CTA present').toBe(1);
    const ctaBox = await touchBox(cta);
    expect(ctaBox.h, 'desktop CTA keeps its 32px density').toBeLessThanOrEqual(36);

    const first = cards.first();
    for (const name of ['Open', 'View plots']) {
      const link = first.getByRole('link', { name, exact: true });
      const box = await touchBox(link);
      expect(box.h, `desktop ${name} keeps its 32px density`).toBeLessThanOrEqual(36);
    }
    const editBox = await touchBox(first.getByRole('button', { name: 'Edit', exact: true }));
    expect(editBox.h, 'desktop Edit keeps its 32px density').toBeLessThanOrEqual(36);

    await page.screenshot({ path: path.join(SHOTS, 'projects-list-1280.png'), fullPage: true });

    expect(errs.consoleErrors, 'desktop console errors').toEqual([]);
    expect(errs.pageErrors, 'desktop page errors').toEqual([]);
    await ctx.close();
  });

  // --- STAFF (non-destructive role): the listing and detail render, but no
  // Remove control ever appears.
  test('mobile 390px — STAFF sees no destructive controls', async ({ browser }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: MOBILE_H },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await staffLogin(page);
    await gotoProjects(page);

    expect(await page.locator(CARDS).count(), 'STAFF sees the card list').toBeGreaterThanOrEqual(1);
    expect(
      await page.locator('main').getByRole('button', { name: 'Remove', exact: true }).count(),
      'STAFF sees no Remove action on the listing'
    ).toBe(0);
    expect(await docOverflow(page), 'STAFF listing overflow').toBeLessThanOrEqual(1);

    const href = await page
      .locator('main a:visible')
      .filter({ hasText: 'Open' })
      .first()
      .getAttribute('href');
    await page.goto(BASE + href);
    await expect(page.locator('main h1').first(), 'STAFF detail heading').not.toBeEmpty({
      timeout: 15000,
    });
    expect(
      await page.locator('main').getByRole('button', { name: 'Remove', exact: true }).count(),
      'STAFF sees no Remove action on the detail'
    ).toBe(0);
    expect(
      await page.locator('main').getByRole('button', { name: 'Edit', exact: true }).count(),
      'STAFF still sees the class-A Edit action'
    ).toBe(1);
    expect(await docOverflow(page), 'STAFF detail overflow').toBeLessThanOrEqual(1);

    expect(errs.consoleErrors, 'STAFF console errors').toEqual([]);
    expect(errs.pageErrors, 'STAFF page errors').toEqual([]);
    await ctx.close();
  });

  // --- Tablet regression (768px, single breakpoint below md): the card grid
  // still owns the presentation, wraps every 80-char probe, stays
  // overflow-free, and keeps the sm+ desktop density for the persistent
  // controls (the 44px bar applies below sm only, per the design system).
  test('tablet 768px — card ownership, containment, long content, errors', async ({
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
    await gotoProjects(page);

    const cards = page.locator(CARDS);
    expect(await cards.count(), 'tablet renders the card grid').toBeGreaterThanOrEqual(1);
    expect(await page.locator(LISTING_TABLE).count(), 'no table on the tablet').toBe(0);
    expect(await docOverflow(page), 'tablet document overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'tablet hidden inner overflow').toBeLessThanOrEqual(1);

    // At sm+ the shared CardHeader intentionally truncates title/location
    // with an ellipsis (pre-existing responsive design, identical for every
    // consumer; the full values remain one tap away on the detail page,
    // where everything wraps). The token must stay contained by that
    // truncation: no document overflow and no element wider than the
    // viewport.
    const probe = await cardLongProbe(page, [
      { sel: 'h2', text: TOKEN_80 },
      { sel: 'div.min-w-0 > p', text: TOKEN_80 },
    ]);
    expect(probe.ok, 'tablet card exposes long-content slots').toBe(true);
    expect(probe.missing, 'all probed tablet slots exist').toEqual([]);
    expect(probe.slots, 'two tablet slots probed').toBe(2);
    expect(probe.docOver, 'tablet token creates no document overflow').toBeLessThanOrEqual(1);
    expect(probe.maxRight, 'tablet token stays inside the viewport').toBeLessThanOrEqual(
      probe.vw + 1
    );
    const ellipsis = await page.evaluate(() => {
      const card = document.querySelector('main div.grid > div:has(h2)');
      const h2 = card?.querySelector('h2') as HTMLElement | null;
      const p = card?.querySelector('div.min-w-0 > p') as HTMLElement | null;
      if (!h2 || !p) return null;
      const hs = getComputedStyle(h2);
      const ps = getComputedStyle(p);
      return {
        h2: { ws: hs.whiteSpace, ov: hs.overflow, to: hs.textOverflow },
        p: { ws: ps.whiteSpace, ov: ps.overflow, to: ps.textOverflow },
      };
    });
    expect(ellipsis, 'tablet slots readable').not.toBeNull();
    expect(ellipsis?.h2.ws, 'tablet title truncates by design').toBe('nowrap');
    expect(ellipsis?.p.ws, 'tablet location truncates by design').toBe('nowrap');

    // Tablet keeps the sm+ desktop density for the persistent controls.
    const cta = page.locator('main button:visible').filter({ hasText: 'New Project' }).first();
    const ctaBox = await touchBox(cta);
    expect(ctaBox.h, 'tablet CTA keeps desktop density').toBeLessThanOrEqual(36);

    await page.screenshot({ path: path.join(SHOTS, 'projects-list-768.png'), fullPage: true });

    expect(errs.consoleErrors, 'tablet console errors').toEqual([]);
    expect(errs.pageErrors, 'tablet page errors').toEqual([]);
    await ctx.close();
  });
});
