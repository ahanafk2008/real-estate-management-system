import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'activity-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile touch bar: the sibling ActivityFilterSelect dropdowns render
// h-11 (44px) triggers and the shared ActivityTimeline entity links carry
// min-h-[44px] — the Dev / Registration Charges remediations established 44px
// for card titles and card row actions. The Activity-owned date picker and
// Apply button measured 133×32 / 59×32 at 320px pre-fix (live probe); the fix
// lifts them to h-11 on mobile (sm:h-8 preserves desktop), so they are held
// to the same bar.
const TOUCH = 44;
// Representative unbroken token: the same 80-char class the Ownership audit
// used to prove hidden-inner-overflow (user-typed notes, long references and
// underscore-joined codes such as REGISTRATION_FEE have no break opportunity).
const TOKEN_80 = 'X'.repeat(80);

// Global Activity rendering model: a server GET-filter page (SearchBar +
// FilterBar with three Meridian dropdowns + date + Apply) driving the shared
// grouped ActivityTimeline feed (day sections → icon rows), with the shared
// Pagination below. No Activity-owned dialogs. The child combinator keeps the
// nested Changed value items (li inside the row's own ul) out of the row set.
// Scoped selectors below resolve inside that feed only, so hidden desktop
// twins can never satisfy them.
const ROWS = 'main section > ul > li:visible';
const DAY_HEADERS = 'main section > p:visible';
const CHANGED_BOXES = `${ROWS} div[class*="max-w-md"]:visible`;
const CHANGED_ITEMS = `${CHANGED_BOXES} li:visible`;
const FILTER_TRIGGERS = [
  'Filter by person',
  'Filter by action',
  'Filter by record type',
] as const;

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

// /activity requires ADMIN (requireAdmin) — MFA login like the BMR audit's
// adminLogin helper.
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

async function gotoActivity(page: Page, qs = '') {
  await page.goto(`${BASE}/activity${qs}`);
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

test.describe('global activity mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — feed readable, filters usable, no overflow, wrapping, tap targets, errors`, async ({ browser }) => {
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
      await gotoActivity(page);

      // --- Feed: heading, description and day-grouped rows render (hard
      // assertions scoped to :visible so a hidden desktop twin can never
      // satisfy them).
      await expect(page.locator('main h1'), 'Activity heading visible').toContainText('Activity');
      await expect(
        page.locator('main').getByText('automatically recorded, immutable', { exact: false }).first(),
        'feed description visible'
      ).toBeVisible();
      const rows = page.locator(ROWS);
      expect(await rows.count(), 'activity feed must render entries').toBeGreaterThanOrEqual(1);
      await expect(page.locator(DAY_HEADERS).first(), 'day-group header visible').toBeVisible();
      const firstText = (await rows.first().innerText()).replace(/\s+/g, ' ');
      expect(firstText.length, 'feed row exposes activity facts').toBeGreaterThan(10);
      // The global Activity surface is a feed, not a table — assert exactly
      // that inside the main column.
      expect(await page.locator('main table:visible').count(), 'no desktop table in the feed').toBe(0);
      // The page owns no dialogs (ErrorState/EmptyState render inline, never
      // as role=dialog) — assert the absence inside <main> explicitly, never
      // silently skip.
      expect(
        await page.locator('main [role="dialog"]:visible').count(),
        'no activity dialog on entry'
      ).toBe(0);

      // --- Filters + search: every required control is present and visible.
      await expect(
        page.locator('main form[role="search"] input:visible'),
        'activity search input visible'
      ).toBeVisible();
      for (const name of FILTER_TRIGGERS) {
        await expect(page.getByRole('button', { name }), `${name} trigger visible`).toBeVisible();
      }
      await expect(
        page.locator('main form[method="get"] input[type="date"]:visible'),
        'date filter visible'
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Apply' }), 'Apply visible').toBeVisible();

      // --- D1: no document overflow and no hidden inner overflow anywhere
      // inside <main> (an inner horizontal scroller can hide content while
      // the document itself stays width-correct).
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      const inner = await page.locator('main *').evaluateAll((els) =>
        Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth))
      );
      expect(inner, 'no inaccessible inner overflow').toBeLessThanOrEqual(1);

      // --- D4 touch bar: filter dropdown triggers (44px by construction) plus
      // the remediated date picker and Apply button (pre-fix 32px) clear it.
      for (const name of FILTER_TRIGGERS) {
        const box = await touchBox(page.getByRole('button', { name }));
        expect(box.h, `${name} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      const dateBox = await touchBox(page.locator('main form[method="get"] input[type="date"]'));
      expect(dateBox.h, 'date input height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const applyBox = await touchBox(page.getByRole('button', { name: 'Apply' }));
      expect(applyBox.h, 'Apply height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      // Search input is the shared h-9 (36px) SearchBar primitive used by ten
      // list pages — deliberately untouched (see final report); it stays
      // full-width and viewport-contained.
      const searchBox = await touchBox(page.locator('main form[role="search"] input'));
      expect(searchBox.w, 'search spans the column').toBeGreaterThan(w / 2);
      const searchRect = await page.locator('main form[role="search"] input').boundingBox();
      expect(searchRect!.x + searchRect!.width, 'search stays inside viewport').toBeLessThanOrEqual(w + 1);

      // --- D2 long-content probe: an 80-char unbroken token in each
      // user-generated slot must wrap inside the viewport. Slots are restored
      // afterwards so no test mutation persists.
      const longProbe = await page.evaluate((token: string) => {
        const row = document.querySelector('main section ul li div.min-w-0') as HTMLElement | null;
        if (!row) return { ok: false as const, why: 'no row' };
        const results: Record<string, { overflow: number; wraps: boolean }> = {};
        const check = (el: HTMLElement) => {
          void document.body.offsetHeight;
          return {
            overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
            wraps: el.getBoundingClientRect().right <= window.innerWidth + 1,
          };
        };
        const actorP = row.querySelector('p') as HTMLElement | null;
        let actorProbe: HTMLElement | null = null;
        if (actorP) {
          actorProbe = document.createElement('span');
          actorProbe.textContent = token;
          actorP.appendChild(actorProbe);
          results.actor = check(actorProbe);
        }
        const entSpan = row.querySelector('a[class*="min-h-"] span, span[class*="break-words"]') as HTMLElement | null;
        let entProbe: HTMLElement | null = null;
        if (entSpan) {
          const orig = entSpan.textContent;
          entSpan.textContent = token;
          results.entity = check(entSpan);
          entSpan.textContent = orig;
        } else {
          entProbe = document.createElement('span');
          entProbe.textContent = token;
          row.appendChild(entProbe);
          results.entity = check(entProbe);
        }
        const sumProbe = document.createElement('p');
        sumProbe.className = 'mt-1 break-words text-[12.5px]';
        sumProbe.textContent = `Probe summary ${token} end`;
        row.appendChild(sumProbe);
        results.summary = check(sumProbe);
        const changedLi = row.querySelector('div[class*="max-w-md"] li') as HTMLElement | null;
        if (changedLi) {
          const cProbe = document.createElement('span');
          cProbe.textContent = token;
          changedLi.appendChild(cProbe);
          results.changed = check(cProbe);
          cProbe.remove();
        }
        if (actorProbe) actorProbe.remove();
        if (entProbe) entProbe.remove();
        sumProbe.remove();
        void document.body.offsetHeight;
        results.final = {
          overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          wraps: true,
        };
        return { ok: true as const, results };
      }, TOKEN_80);
      expect(longProbe.ok, 'feed row exposes probe slots').toBe(true);
      if (longProbe.ok) {
        for (const slot of ['actor', 'entity', 'summary'] as const) {
          expect(longProbe.results[slot]?.overflow, `${slot} long token must not overflow`).toBeLessThanOrEqual(1);
          expect(longProbe.results[slot]?.wraps, `${slot} long token must wrap inside the viewport`).toBe(true);
        }
        if (longProbe.results.changed) {
          expect(longProbe.results.changed.overflow, 'changed long token must not overflow').toBeLessThanOrEqual(1);
          expect(longProbe.results.changed.wraps, 'changed long token must wrap').toBe(true);
        }
        expect(longProbe.results.final?.overflow, 'slots restored after probe').toBeLessThanOrEqual(1);
      }
      if (w === 320 || w === 390) {
        await page.screenshot({ path: path.join(SHOTS, `global-feed-${w}.png`), fullPage: true });
      }

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // D5 + filter interaction: every Activity-owned dropdown opens contained,
  // scrolls internally when long, selects, and dismisses via Escape and
  // outside click. Selection + Apply drives the GET filter (asserted last —
  // it navigates).
  for (const w of [320, 390]) {
    test(`mobile ${w}px — filter dropdowns contained, selectable, escapable`, async ({ browser }) => {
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
      await gotoActivity(page);

      // Person (directory) and record-type (16 types) menus are long and must
      // scroll inside their viewport-capped menu; the 5-row action menu must
      // show whole (nothing clipped).
      const longLists: Record<(typeof FILTER_TRIGGERS)[number], boolean> = {
        'Filter by person': true,
        'Filter by action': false,
        'Filter by record type': true,
      };
      for (const name of FILTER_TRIGGERS) {
        const trigger = page.getByRole('button', { name });
        await trigger.scrollIntoViewIfNeeded();
        await expect(trigger, `${name} trigger visible`).toBeVisible();
        await trigger.click();
        const list = page.locator('[role="listbox"]:visible');
        await expect(list, `${name} listbox opens`).toBeVisible({ timeout: 5000 });
        const lb = await list.boundingBox();
        expect(lb, `${name} listbox renders`).not.toBeNull();
        expect(lb!.x, `${name} listbox left`).toBeGreaterThanOrEqual(-1);
        expect(lb!.x + lb!.width, `${name} listbox right`).toBeLessThanOrEqual(w + 1);
        const geometry = await list.evaluate((el) => ({
          scrollH: el.scrollHeight,
          clientH: el.clientHeight,
        }));
        if (longLists[name]) {
          expect(geometry.scrollH, `${name} long list scrolls internally`).toBeGreaterThan(geometry.clientH + 1);
          expect(geometry.clientH, `${name} menu capped to the viewport`).toBeLessThanOrEqual(321);
        } else {
          expect(geometry.scrollH, `${name} short list shows whole`).toBeLessThanOrEqual(geometry.clientH + 1);
        }
        await page.keyboard.press('Escape');
        await expect(list, `Escape closes ${name}`).toBeHidden({ timeout: 5000 });
        await trigger.click();
        await expect(list, `${name} listbox reopens`).toBeVisible({ timeout: 5000 });
        await page.mouse.click(4, 400);
        await expect(list, `outside click closes ${name}`).toBeHidden({ timeout: 5000 });
      }

      // Selection works: picking CREATE updates the trigger label and the
      // hidden GET field (asserted before Apply, which navigates away).
      const actionTrigger = page.getByRole('button', { name: 'Filter by action' });
      await actionTrigger.click();
      const listbox = page.locator('[role="listbox"]:visible');
      await expect(listbox, 'action listbox opens for selection').toBeVisible({ timeout: 5000 });
      await listbox.getByRole('option', { name: 'CREATE' }).click();
      await expect(actionTrigger, 'trigger reflects selection').toContainText('CREATE');
      expect(
        await page.locator('main form[method="get"] input[name="action"]').inputValue(),
        'hidden GET field carries the selection'
      ).toBe('CREATE');
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'filter-selected-390.png') });

      // Apply submits the GET filter (done last — it leaves the page).
      await page.getByRole('button', { name: 'Apply' }).click();
      await page.waitForURL(/action=CREATE/, { timeout: 60000 });
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      expect(await docOverflow(page), 'filtered page overflow').toBeLessThanOrEqual(1);
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'filter-open-390.png'), fullPage: false });
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'filter-open-320.png'), fullPage: false });

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // Entity links + Changed wrapping on a filter with linkable rows: the
  // unfiltered first page is currently PROFILE-only (no links), so the
  // ?type=customers view (proven 300+ Changed rows + customer links) carries
  // the link touch assertions and the Changed inner-overflow assertion.
  for (const w of [320, 390, 440]) {
    test(`mobile ${w}px — entity links ≥44px, changed rows never clip`, async ({ browser }) => {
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
      await gotoActivity(page, '?type=customers');

      const links = page.locator(`${ROWS} a:visible`);
      expect(await links.count(), 'entity links render on the customers filter').toBeGreaterThanOrEqual(1);
      for (let i = 0; i < Math.min(await links.count(), 6); i++) {
        const box = await touchBox(links.nth(i));
        expect(box.h, `entity link ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `entity link ${i} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      expect(await page.locator(CHANGED_ITEMS).count(), 'changed rows render').toBeGreaterThanOrEqual(1);
      const inner = await page.locator(CHANGED_ITEMS).evaluateAll((els) =>
        Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth))
      );
      expect(inner, 'changed rows must not clip their values').toBeLessThanOrEqual(1);
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);

      // Every entity link targets a record route; following the first lands
      // on the record (done last — it leaves /activity).
      const firstLink = links.first();
      await expect(firstLink, 'first entity link visible').toBeVisible();
      const href = await firstLink.getAttribute('href');
      expect(href, 'entity link targets a record route').toMatch(/^\/customers\/[0-9a-f-]{36}$/);
      await firstLink.click({ timeout: 10000 });
      await page.waitForURL(new RegExp(`${href}$`), { timeout: 60000 });
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      expect(await docOverflow(page), 'detail page overflow').toBeLessThanOrEqual(1);

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  test('mobile 320px — search works, long query contained, empty state clean', async ({ browser }) => {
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
    await gotoActivity(page);

    // Long unbroken query stays inside the viewport while typing.
    const search = page.locator('main form[role="search"] input');
    await expect(search, 'search input visible').toBeVisible();
    await search.fill(TOKEN_80);
    expect(await docOverflow(page), 'long query must not overflow').toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, 'search-state-320.png'), fullPage: false });

    // Submitting an impossible query yields the empty state — contained,
    // with the filters still operable (done last — it navigates).
    await search.press('Enter');
    await page.waitForURL(/q=/, { timeout: 60000 });
    await expect(page.locator('main').getByText('No activity').first(), 'empty state visible').toBeVisible();
    await expect(
      page.locator('main').getByText('Nothing recorded for the selected filters.').first(),
      'empty description visible'
    ).toBeVisible();
    expect(await docOverflow(page), 'empty-state overflow').toBeLessThanOrEqual(1);
    // Filters remain usable from the empty state.
    await expect(page.getByRole('button', { name: 'Filter by person' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply' })).toBeVisible();

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  test('mobile 320px — pagination usable, correct state, no overflow', async ({ browser }) => {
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
    await gotoActivity(page);

    // D7: the control fits at 320px (wraps to two lines by construction),
    // labels never overlap, state reads correctly, nothing overflows.
    const nav = page.locator('main nav:visible');
    await expect(nav, 'pagination visible').toBeVisible();
    const navBox = await nav.boundingBox();
    expect(navBox, 'pagination renders').not.toBeNull();
    expect(navBox!.x + navBox!.width, 'pagination stays inside viewport').toBeLessThanOrEqual(320 + 1);
    await expect(nav.getByText(/page 1 of/), 'current page state readable').toBeVisible();
    const next = nav.getByRole('link', { name: 'Next' });
    await expect(next, 'Next link visible').toBeVisible();
    // Page-number links never overlap each other.
    const overlap = await nav.locator('a:visible').evaluateAll((els) => {
      const rs = els.map((el) => el.getBoundingClientRect());
      for (let i = 1; i < rs.length; i++) {
        if (rs[i].left < rs[i - 1].right - 1) return true;
      }
      return false;
    });
    expect(overlap, 'pagination labels must not overlap').toBe(false);
    expect(await docOverflow(page), 'pagination page overflow').toBeLessThanOrEqual(1);

    // Next advances the GET page (done last — it navigates).
    await next.click({ timeout: 10000 });
    await page.waitForURL(/page=2/, { timeout: 60000 });
    await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
    await expect(nav.getByText(/page 2 of/), 'page 2 state readable').toBeVisible();
    expect(await docOverflow(page), 'page-2 overflow').toBeLessThanOrEqual(1);

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  test('tablet 768px and desktop 1280px — layout preserved, no redesign', async ({ browser }) => {
    test.setTimeout(240000);

    // Tablet 768: same feed + filters, no desktop table appears, no overflow.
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
      await adminLogin(page);
      await gotoActivity(page);
      expect(await page.locator(ROWS).count(), 'tablet feed renders').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'still no table at tablet').toBe(0);
      await expect(page.getByRole('button', { name: 'Filter by person' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Apply' })).toBeVisible();
      expect(await docOverflow(page), 'tablet overflow').toBeLessThanOrEqual(1);
      expect(cerrs).toEqual([]);
      expect(perrs).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'global-tablet-768.png'), fullPage: true });
      await ctx.close();
    }

    // Desktop 1280: filter/search arrangement preserved (single FilterBar
    // row), feed geometry preserved, desktop 32px date/Apply intact, no
    // overflow.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoActivity(page);
      expect(await page.locator(ROWS).count(), 'desktop feed renders').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'still no table at desktop').toBe(0);
      await expect(page.getByRole('button', { name: 'Filter by person' })).toBeVisible();
      const dateBox = await touchBox(page.locator('main form[method="get"] input[type="date"]'));
      expect(dateBox.h, 'desktop date height preserved at 32').toBe(32);
      const applyBox = await touchBox(page.getByRole('button', { name: 'Apply' }));
      expect(applyBox.h, 'desktop Apply height preserved at 32').toBe(32);
      expect(await docOverflow(page), 'desktop overflow').toBeLessThanOrEqual(1);
      const inner = await page.locator(CHANGED_ITEMS).evaluateAll((els) =>
        els.length === 0 ? 0 : Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth))
      );
      expect(inner, 'desktop changed rows intact').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'global-desktop-1280.png'), fullPage: true });
      await ctx.close();
    }
  });
});
