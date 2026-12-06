import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'audit-logs-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix (all < lg, so the mobile card list owns them).
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile action bar: the Audit Logs-owned Details button and activity
// chip render h-11 / min-h-[44px] (live probe pre-fix: Details 91x36, chip
// 127x20 at 390px). Dialog toggles carry min-h-[44px] below sm and keep their
// natural 32/40px desktop heights.
const TOUCH = 44;
// Representative unbroken token: the same 80-char class the Activity audit used
// to prove hidden-inner-overflow (user-typed notes, long references and
// underscore-joined codes have no break opportunity).
const TOKEN_80 = 'X'.repeat(80);

// Global Audit Logs rendering model: a server GET-search page (shared
// SearchBar `q` only — no Audit Logs-owned selects/dropdowns) driving
// AuditLogsTable, which renders a desktop <table> (lg+ only) and a mobile
// card list (below lg) so Activity, Description and Performed By stay visible
// instead of hiding behind horizontal scrolling. Row tap / Details opens the
// Audit Details CenteredDialog (no footer). The child combinator keeps nested
// FieldRow/section content out of the card set; :visible keeps hidden desktop
// twins from ever satisfying an assertion.
const CARDS = 'main > div ul > li:visible';
const TABLE = 'main table:visible';
const TABLE_ROWS = 'main table tbody tr:visible';
const SEARCH_INPUT = 'main form[role="search"] input:visible';
const PAG_NAV = 'main nav:visible';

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

// /audit-logs requires ADMIN (requireAdmin) — MFA login like the Activity audit.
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

async function gotoAuditLogs(page: Page, qs = '') {
  await page.goto(`${BASE}/audit-logs${qs}`);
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
    const r = (node as HTMLElement).getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
}

test.describe('global audit logs mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — cards readable, search usable, no overflow, wrapping, tap targets, errors`, async ({ browser }) => {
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
      await gotoAuditLogs(page);

      // --- Rendering model: heading + mobile cards; the desktop table stays
      // hidden below lg (hard assertions scoped to :visible so the hidden
      // twin can never satisfy them).
      await expect(page.locator('main h1'), 'Audit Logs heading visible').toContainText('Audit Logs');
      await expect(
        page.locator('main').getByText('Immutable trail of every important change', { exact: false }).first(),
        'page description visible'
      ).toBeVisible();
      const cards = page.locator(CARDS);
      expect(await cards.count(), 'mobile card list must render entries').toBeGreaterThanOrEqual(1);
      await expect(page.locator(TABLE), 'desktop table hidden on mobile').toBeHidden();
      // Every meaningful desktop field stays represented on the card.
      const first = cards.first();
      await expect(first.getByRole('button', { name: /View details for/ }), 'activity chip visible').toBeVisible();
      await expect(first.getByText('Description', { exact: true }), 'Description label visible').toBeVisible();
      await expect(first.getByText('Performed By', { exact: true }), 'Performed By label visible').toBeVisible();
      await expect(first.getByRole('button', { name: 'Details', exact: true }), 'Details action visible').toBeVisible();
      // Audit Logs owns no dropdowns/selects — the only filter is the shared
      // search input (assert the absence inside <main> explicitly).
      expect(await page.locator('main select:visible').count(), 'no Audit Logs-owned selects').toBe(0);
      expect(await page.locator('main [role="listbox"]:visible').count(), 'no Audit Logs-owned listbox').toBe(0);
      await expect(page.locator(SEARCH_INPUT), 'search input visible').toBeVisible();

      // --- D1/D2: no document overflow and no hidden inner overflow anywhere
      // inside <main> (an inner horizontal scroller can hide content while
      // the document itself stays width-correct).
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      const inner = await page.locator('main *').evaluateAll((els) =>
        Math.max(0, ...els.map((el) => (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth))
      );
      expect(inner, 'no inaccessible inner overflow').toBeLessThanOrEqual(1);

      // --- D4 touch bar: the Audit Logs-owned Details button (h-11) and
      // activity chip (min-h-44) clear 44px. The shared SearchBar stays h-9
      // (36px) by construction across ten list pages — deliberately
      // untouched; it stays full-width and viewport-contained.
      const detailsBox = await touchBox(first.getByRole('button', { name: 'Details', exact: true }));
      expect(detailsBox.h, 'Details height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(detailsBox.w, 'Details width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const chipBox = await touchBox(first.getByRole('button', { name: /View details for/ }));
      expect(chipBox.h, 'activity chip height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(chipBox.w, 'activity chip width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const searchBox = await touchBox(page.locator(SEARCH_INPUT));
      expect(searchBox.w, 'search spans the column').toBeGreaterThan(w / 2);
      const searchRect = await page.locator(SEARCH_INPUT).boundingBox();
      expect(searchRect!.x + searchRect!.width, 'search stays inside viewport').toBeLessThanOrEqual(w + 1);

      // --- D3 long-content probe: an 80-char unbroken token in each
      // user-generated slot (long actor, long entity/description, long
      // event name on the chip) must wrap inside the viewport. Slots are
      // restored afterwards so no test mutation persists.
      const longProbe = await page.evaluate((token: string) => {
        const card = document.querySelector('main > div ul > li') as HTMLElement | null;
        if (!card) return { ok: false as const, why: 'no card' };
        const vw = window.innerWidth;
        const results: Record<string, { overflow: number; wraps: boolean }> = {};
        const docOver = () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const chip = card.querySelector('button[aria-label^="View details"]') as HTMLElement | null;
        let chipOrig = '';
        if (chip) {
          chipOrig = chip.textContent ?? '';
          chip.textContent = token;
          void document.body.offsetHeight;
          results.event = { overflow: docOver(), wraps: chip.getBoundingClientRect().right <= vw + 1 };
          chip.textContent = chipOrig;
        }
        const dds = [...card.querySelectorAll('dd')] as HTMLElement[];
        dds.forEach((dd, i) => {
          const orig = dd.textContent ?? '';
          dd.textContent = `Probe ${token} end`;
          void document.body.offsetHeight;
          results[`slot${i}`] = { overflow: docOver(), wraps: dd.getBoundingClientRect().right <= vw + 1 };
          dd.textContent = orig;
        });
        void document.body.offsetHeight;
        results.final = { overflow: docOver(), wraps: true };
        return { ok: true as const, results };
      }, TOKEN_80);
      expect(longProbe.ok, 'card exposes probe slots').toBe(true);
      if (longProbe.ok) {
        expect(longProbe.results.event?.overflow, 'long event name must not overflow').toBeLessThanOrEqual(1);
        expect(longProbe.results.event?.wraps, 'long event name must wrap inside the viewport').toBe(true);
        for (const slot of ['slot0', 'slot1'] as const) {
          expect(longProbe.results[slot]?.overflow, `card ${slot} long token must not overflow`).toBeLessThanOrEqual(1);
          expect(longProbe.results[slot]?.wraps, `card ${slot} long token must wrap`).toBe(true);
        }
        expect(longProbe.results.final?.overflow, 'slots restored after probe').toBeLessThanOrEqual(1);
      }
      if (w === 320 || w === 390) {
        await page.screenshot({ path: path.join(SHOTS, `audit-cards-${w}.png`), fullPage: true });
      }

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // D7 dialog: contained at 320/390, readable, internally scrollable,
  // close/Escape/outside-click. Uses ?q=payment so rows carry business
  // context + Previous/New Data (Technical Details + expandable sections).
  for (const w of [320, 390]) {
    test(`mobile ${w}px — Audit Details dialog contained, wrapping, scrollable, dismissable`, async ({ browser }) => {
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
      await gotoAuditLogs(page, '?q=payment');

      const dialog = page.getByRole('dialog', { name: 'Audit Details' });
      const firstCard = page.locator(CARDS).first();
      await firstCard.getByRole('button', { name: 'Details', exact: true }).click();
      await expect(dialog, 'Audit Details dialog opens').toBeVisible({ timeout: 8000 });

      // Panel fully contained; header/title visible; close meets the bar.
      const panel = dialog.locator('.sheet-panel');
      const box = await panel.boundingBox();
      expect(box, 'dialog panel renders').not.toBeNull();
      expect(box!.x, 'panel left edge').toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width, 'panel stays inside viewport').toBeLessThanOrEqual(w + 1);
      await expect(dialog.getByText('Audit Details', { exact: true }), 'dialog title visible').toBeVisible();
      const closeBox = await touchBox(dialog.getByRole('button', { name: 'Close' }));
      expect(closeBox.h, 'close height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(closeBox.w, 'close width ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      await expect(dialog.getByText('Description', { exact: true }), 'description label visible').toBeVisible();
      await expect(dialog.getByText('Performed By', { exact: true }), 'performer label visible').toBeVisible();

      // Toggles meet the mobile bar (payment rows always carry Technical
      // Details; expandable sections appear for Previous/New Data objects).
      const toggles = dialog.locator('button[aria-expanded]:visible');
      expect(await toggles.count(), 'dialog exposes disclosure toggles').toBeGreaterThanOrEqual(1);
      for (let i = 0; i < await toggles.count(); i++) {
        const b = await touchBox(toggles.nth(i));
        expect(b.h, `disclosure toggle ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }

      // Expand everything, then prove long actor / entity / event / summary /
      // before-after values wrap with no inner overflow (base measured 433px
      // on description and 26px on UUID FieldRows pre-fix at 320px).
      for (let i = 0; i < await toggles.count(); i++) {
        if ((await toggles.nth(i).getAttribute('aria-expanded')) === 'false') {
          await toggles.nth(i).click();
        }
      }
      await page.waitForTimeout(400);
      const longProbe = await page.evaluate((token: string) => {
        const dlgs = [...document.querySelectorAll('[role="dialog"]')];
        const d = dlgs.find((x) => (x.textContent ?? '').includes('Audit Details')) as HTMLElement | null;
        if (!d) return { ok: false as const, why: 'no dialog' };
        const targets: Array<[string, HTMLElement]> = [];
        const descLabel = [...d.querySelectorAll('p')].find((p) => (p.textContent ?? '').trim() === 'Description');
        const byLabel = [...d.querySelectorAll('p')].find((p) => (p.textContent ?? '').trim() === 'Performed By');
        if (descLabel?.nextElementSibling) targets.push(['actor-event-summary', descLabel.nextElementSibling as HTMLElement]);
        if (byLabel?.nextElementSibling) targets.push(['actor', byLabel.nextElementSibling as HTMLElement]);
        const bizGrids = [...d.querySelectorAll('div[class*="[&>div]:min-w-0"]')];
        const bizPs: HTMLElement[] = [];
        bizGrids.forEach((g) => g.querySelectorAll('p').forEach((p) => {
          if (!(p as HTMLElement).className.includes('text-xs')) bizPs.push(p as HTMLElement);
        }));
        bizPs.slice(0, 6).forEach((p, i) => targets.push([`entity${i}`, p]));
        const summaryP = [...d.querySelectorAll('p')].find((p) => (p as HTMLElement).className.includes('whitespace-pre-wrap'));
        if (summaryP) targets.push(['summary', summaryP as HTMLElement]);
        const fieldVals = [...d.querySelectorAll('div.min-w-0')].filter((x) => (x as HTMLElement).className.includes('break-all'));
        (fieldVals as HTMLElement[]).slice(0, 6).forEach((v, i) => targets.push([`before-after${i}`, v]));
        const origs = new Map<HTMLElement, string | null>();
        for (const [, el] of targets) { if (!origs.has(el)) { origs.set(el, el.textContent); el.textContent = token; } }
        void document.body.offsetHeight;
        let maxInner = 0;
        let maxSel = '';
        d.querySelectorAll('*').forEach((el) => {
          const o = (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth;
          if (o > maxInner) { maxInner = o; maxSel = `${(el as HTMLElement).tagName}.${String((el as HTMLElement).className).slice(0, 80)}`; }
        });
        const docOver = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        for (const [el, o] of origs) el.textContent = o;
        void document.body.offsetHeight;
        return { ok: true as const, maxInner, maxSel, docOver, nTargets: targets.length };
      }, TOKEN_80);
      expect(longProbe.ok, 'dialog exposes probe slots').toBe(true);
      if (longProbe.ok) {
        expect(longProbe.nTargets, 'dialog probes real value slots').toBeGreaterThanOrEqual(3);
        expect(longProbe.maxInner, `long values must not overflow inner containers (worst: ${longProbe.maxSel})`).toBeLessThanOrEqual(1);
        expect(longProbe.docOver, 'long values must not overflow the document').toBeLessThanOrEqual(1);
      }

      // Internal scrolling works: the modal's own capped body
      // (max-h-[70vh] overflow-y-auto) scrolls once fully expanded.
      const scroller = dialog.locator('.sheet-panel div.max-h-\\[70vh\\]').first();
      await expect(scroller, 'dialog body scroll container present').toBeVisible();
      const canScroll = await scroller.evaluate((el) => (el as HTMLElement).scrollHeight > (el as HTMLElement).clientHeight + 1);
      expect(canScroll, 'expanded dialog body scrolls internally').toBe(true);
      await scroller.evaluate((el) => { (el as HTMLElement).scrollTop = (el as HTMLElement).scrollHeight; });
      const stillContained = await panel.boundingBox();
      expect(stillContained!.x + stillContained!.width, 'panel stays contained after scrolling').toBeLessThanOrEqual(w + 1);
      // The dialog owns no footer (info-only modal) — assert exactly that.
      expect(await dialog.locator('footer:visible').count(), 'dialog has no footer by design').toBe(0);
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'audit-dialog-390.png') });

      // Dismissals: Escape, outside-click (overlay), Close button.
      await page.keyboard.press('Escape');
      await expect(dialog, 'Escape closes the dialog').toBeHidden({ timeout: 5000 });
      await firstCard.getByRole('button', { name: 'Details', exact: true }).click();
      await expect(dialog, 'dialog reopens').toBeVisible({ timeout: 8000 });
      await page.mouse.click(8, 300);
      await expect(dialog, 'outside-click closes the dialog').toBeHidden({ timeout: 5000 });
      await firstCard.getByRole('button', { name: 'Details', exact: true }).click();
      await expect(dialog, 'dialog reopens for Close').toBeVisible({ timeout: 8000 });
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'audit-dialog-320.png') });
      await dialog.getByRole('button', { name: 'Close' }).click();
      await expect(dialog, 'Close button closes the dialog').toBeHidden({ timeout: 5000 });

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
    await gotoAuditLogs(page);

    // Long unbroken query stays inside the viewport while typing.
    const search = page.locator(SEARCH_INPUT);
    await expect(search, 'search input visible').toBeVisible();
    await search.fill(TOKEN_80);
    expect(await docOverflow(page), 'long query must not overflow').toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, 'audit-search-320.png') });

    // Submitting an impossible query yields the empty state — contained,
    // with the search still operable and the value preserved (done last —
    // it navigates).
    await search.press('Enter');
    await page.waitForURL(/q=/, { timeout: 60000 });
    await expect(page.locator('main').getByText('No audit events').first(), 'empty state visible').toBeVisible();
    expect(await docOverflow(page), 'empty-state overflow').toBeLessThanOrEqual(1);
      // Text inputs scroll their own value natively by design, so they are
      // excluded from the inner-overflow scan (an 80-char query must not
      // count as a defect).
      const inner = await page.locator('main *:not(input):not(textarea):not(select)').evaluateAll((els) =>
        els.length === 0
          ? 0
          : Math.max(0, ...els.map((el) => (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth))
      );
      expect(inner, 'empty-state inner overflow').toBeLessThanOrEqual(1);
    const kept = page.locator(SEARCH_INPUT);
    await expect(kept, 'search stays usable from the empty state').toBeVisible();
    expect(await kept.inputValue(), 'search value persists after submit').toContain(TOKEN_80.slice(0, 20));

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
    await gotoAuditLogs(page);

    // The shared Pagination wraps to two lines by construction at 320px;
    // labels never overlap, state reads correctly, nothing overflows.
    const nav = page.locator(PAG_NAV);
    await expect(nav, 'pagination visible').toBeVisible();
    const navBox = await nav.boundingBox();
    expect(navBox, 'pagination renders').not.toBeNull();
    expect(navBox!.x + navBox!.width, 'pagination stays inside viewport').toBeLessThanOrEqual(320 + 1);
    await expect(nav.getByText(/page 1 of/), 'current page state readable').toBeVisible();
    const next = nav.getByRole('link', { name: 'Next' });
    await expect(next, 'Next link visible').toBeVisible();
    const overlap = await nav.locator('a:visible').evaluateAll((els) => {
      const rs = els.map((el) => (el as HTMLElement).getBoundingClientRect());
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

    // Tablet 768: same card list as mobile (below lg), no desktop table.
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
      await gotoAuditLogs(page);
      expect(await page.locator(CARDS).count(), 'tablet cards render').toBeGreaterThanOrEqual(1);
      await expect(page.locator(TABLE), 'still no table at tablet').toBeHidden();
      await expect(page.locator(SEARCH_INPUT), 'tablet search visible').toBeVisible();
      expect(await docOverflow(page), 'tablet overflow').toBeLessThanOrEqual(1);
      expect(cerrs).toEqual([]);
      expect(perrs).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'audit-tablet-768.png'), fullPage: true });
      await ctx.close();
    }

    // Desktop 1280: original table + filter/pagination arrangement
    // preserved; dialog + content geometry unchanged.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await adminLogin(page);
      await gotoAuditLogs(page, '?q=payment');
      expect(await page.locator(TABLE_ROWS).count(), 'desktop table renders rows').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main > div ul').count(), 'mobile card list present but hidden at desktop').toBe(1);
      await expect(page.locator('main > div ul'), 'mobile card list hidden at desktop').toBeHidden();
      await expect(page.locator(SEARCH_INPUT), 'desktop search visible').toBeVisible();
      await expect(page.locator(PAG_NAV), 'desktop pagination preserved').toBeVisible();

      // Row click opens the same dialog; desktop toggle heights keep their
      // natural 32px (Technical Details) / ~40px (expandable) geometry.
      await page.locator(TABLE_ROWS).first().click();
      const dialog = page.getByRole('dialog', { name: 'Audit Details' });
      await expect(dialog, 'desktop dialog opens').toBeVisible({ timeout: 8000 });
      const panel = await dialog.locator('.sheet-panel').boundingBox();
      expect(panel!.x + panel!.width, 'desktop dialog contained').toBeLessThanOrEqual(1280 + 1);
      const techToggle = dialog.getByRole('button', { name: /Technical Details/ });
      await expect(techToggle, 'Technical Details toggle present').toBeVisible();
      const techBox = await touchBox(techToggle);
      expect(techBox.h, 'desktop Technical Details height preserved at 32').toBe(32);
      await techToggle.click();
      await page.waitForTimeout(400);
      const labelTrack = await dialog.evaluate(() => {
        const dlgs = [...document.querySelectorAll('[role="dialog"]')];
        const d = dlgs.find((x) => (x.textContent ?? '').includes('Audit Details')) as HTMLElement | null;
        const grid = d?.querySelector('div[class*="sm:grid-cols-[minmax(120px"]') as HTMLElement | null;
        const first = grid?.firstElementChild as HTMLElement | null;
        return first ? Math.round(first.getBoundingClientRect().width) : -1;
      });
      expect(labelTrack, 'desktop FieldRow label track preserved (≥120px)').toBeGreaterThanOrEqual(119);
      const dlgInner = await page.evaluate(() => {
        const dlgs = [...document.querySelectorAll('[role="dialog"]')];
        const d = dlgs.find((x) => (x.textContent ?? '').includes('Audit Details')) as HTMLElement | null;
        let mi = 0;
        d?.querySelectorAll('*').forEach((el) => {
          mi = Math.max(mi, (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth);
        });
        return mi;
      });
      expect(dlgInner, 'desktop dialog inner overflow').toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
      await expect(dialog, 'desktop Escape closes').toBeHidden({ timeout: 5000 });

      expect(await docOverflow(page), 'desktop overflow').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'audit-desktop-1280.png'), fullPage: true });
      await ctx.close();
    }
  });
});
