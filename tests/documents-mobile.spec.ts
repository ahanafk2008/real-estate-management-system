import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'documents-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile touch bar: Dev / Registration Charges remediations
// established min-h/min-w 44px for card actions; Activity entity links carry
// min-h-[44px]. The Documents hub's Browse links are the same card-action
// surface (live probe pre-fix: Browse customers 136x18, Browse BMR 160x18,
// Back 47x19), so the two Documents-owned links are held to the same bar.
// The PageHeader Back link is shared (not Documents-owned) and stays untouched.
const TOUCH = 44;
// Representative values: 80-char filename + 80-char entity + unbroken token,
// the same class the Ownership / Activity audits used.
const FILE_80 = 'a'.repeat(76) + '.pdf';
const ENTITY_80 = 'E'.repeat(80);
const TOKEN_80 = 'X'.repeat(80);

// Global /documents rendering model: a navigation hub (PageHeader + a
// responsive grid of two Cards), NOT a document listing. There is no table,
// no search/filter, no upload dialog, no dropdown, no menu, no pagination
// owned by this page. Selectors below are scoped to <main> + :visible so a
// hidden desktop twin can never satisfy them.
const CARDS = 'main .grid > div:visible';
const CUSTOMER_LINK = 'main a[href="/customers"]:visible';
const BMRS_LINK = 'main a[href="/bmrs"]:visible';

async function staffLogin(page: Page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}

async function gotoDocuments(page: Page) {
  await page.goto(BASE + '/documents');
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

async function inViewport(el: Locator) {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1;
  });
}

test.describe('global documents mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — hub cards, no overflow, data parity, touch targets, errors`, async ({ browser }) => {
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
      await gotoDocuments(page);

      // --- Responsive representation: the hub grid renders exactly the two
      // navigation cards in a single column on phones (hard assertions scoped
      // to :visible so a hidden desktop twin can never satisfy them). The hub
      // owns no desktop table (D1 N/A by construction — there is no listing).
      await expect(page.locator('main h1'), 'Documents heading visible').toContainText('Documents');
      await expect(
        page.locator('main').getByText('Uploaded files live on customer and BMR records', { exact: false }).first(),
        'hub subtitle visible'
      ).toBeVisible();
      const cards = page.locator(CARDS);
      expect(await cards.count(), 'hub renders exactly two cards').toBe(2);
      expect(await page.locator('main table:visible').count(), 'no desktop table on the hub').toBe(0);
      const cols = await page.evaluate(() => {
        const g = document.querySelector('main .grid');
        return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : -1;
      });
      expect(cols, 'single-column grid on phones').toBe(1);

      // Every meaningful hub fact stays accessible on mobile.
      const hubText = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
      expect(hubText, 'customer card title accessible').toMatch(/Customer documents/);
      expect(hubText, 'customer card description accessible').toMatch(/NID, photographs/);
      expect(hubText, 'BMR card title accessible').toMatch(/BMR documents/);
      expect(hubText, 'BMR card description accessible').toMatch(/Booking paperwork/);
      await expect(page.locator(CUSTOMER_LINK), 'Browse customers link visible').toBeVisible();
      await expect(page.locator(BMRS_LINK), 'Browse BMR accounts link visible').toBeVisible();

      // --- D1/D2: no document overflow and no inaccessible inner overflow
      // anywhere inside <main>.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      const inner = await page.locator('main *').evaluateAll((els) =>
        Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth))
      );
      expect(inner, 'no inaccessible inner overflow').toBeLessThanOrEqual(1);
      // Nothing inside <main> may be wider than the viewport.
      const widest = await page
        .locator('main *')
        .evaluateAll((els, vw) => Math.max(0, ...els.map((el) => el.getBoundingClientRect().width - vw)), w);
      expect(widest, 'no element wider than the viewport').toBeLessThanOrEqual(1);

      // --- D4 touch bar: the two Documents-owned Browse links clear 44px.
      for (const sel of [CUSTOMER_LINK, BMRS_LINK] as const) {
        const link = page.locator(sel);
        await link.scrollIntoViewIfNeeded();
        const box = await touchBox(link);
        expect(box.h, `${sel} touch height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `${sel} touch width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(await inViewport(link), `${sel} reachable without clipping`).toBe(true);
      }

      // --- D3 long-content probe on the hub's own user-content-adjacent slot
      // (card title h2 carries break-words by construction): an 80-char
      // filename, an 80-char entity and an 80-char unbroken token must wrap
      // inside the viewport. Slots are restored afterwards. (Card
      // descriptions / the PageHeader subtitle hold only static short system
      // strings, so no filename/entity slot exists there — D3 N/A beyond the
      // title slot + the real-content overflow assertions above.)
      const longProbe = await page.evaluate(
        ({ file, entity, token }: { file: string; entity: string; token: string }) => {
          const h2 = document.querySelector('main .grid > div h2') as HTMLElement | null;
          if (!h2) return { ok: false as const, why: 'no title slot' };
          const orig = h2.textContent;
          const results: Record<string, { overflow: number; wraps: boolean }> = {};
          for (const [key, value] of Object.entries({ file, entity, token })) {
            h2.textContent = value;
            void document.body.offsetHeight;
            results[key] = {
              overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
              wraps: h2.getBoundingClientRect().right <= window.innerWidth + 1,
            };
          }
          h2.textContent = orig;
          void document.body.offsetHeight;
          results.final = {
            overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
            wraps: true,
          };
          return { ok: true as const, results };
        },
        { file: FILE_80, entity: ENTITY_80, token: TOKEN_80 }
      );
      expect(longProbe.ok, 'card title slot exists').toBe(true);
      if (longProbe.ok) {
        for (const slot of ['file', 'entity', 'token'] as const) {
          expect(longProbe.results[slot]?.overflow, `${slot} must not overflow the document`).toBeLessThanOrEqual(1);
          expect(longProbe.results[slot]?.wraps, `${slot} must stay inside the viewport`).toBe(true);
        }
        expect(longProbe.results.final?.overflow, 'slot restored after probe').toBeLessThanOrEqual(1);
      }

      // --- Documents-owned negatives: the hub owns no search/filter dialog,
      // upload flow, dropdown, menu or pagination (asserted explicitly, never
      // silently skipped). The AppShell global search lives outside <main>.
      expect(await page.locator('main form[role="search"]:visible').count(), 'no Documents-owned search').toBe(0);
      expect(
        await page.locator('main button:visible').filter({ hasText: /Add document|Upload|Filter|Apply|Clear/ }).count(),
        'no Documents-owned upload/filter controls'
      ).toBe(0);
      expect(await page.locator('main input[type="file"]').count(), 'no Documents-owned file picker').toBe(0);
      expect(await page.locator('main [role="dialog"]:visible').count(), 'no Documents dialog on entry').toBe(0);
      expect(await page.locator('main [role="listbox"]:visible').count(), 'no Documents listbox on entry').toBe(0);
      expect(await page.locator('main [role="menu"]:visible').count(), 'no Documents menu on entry').toBe(0);
      expect(await page.locator('main nav:visible').count(), 'no Documents pagination').toBe(0);

      if (w === 320 || w === 390) {
        await page.screenshot({ path: path.join(SHOTS, `documents-hub-${w}.png`), fullPage: true });
      }

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  for (const w of [320, 390, 440]) {
    test(`mobile ${w}px — browse links navigate to the owning records`, async ({ browser }) => {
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
      await gotoDocuments(page);

      // Browse customers lands on the customers workspace (done first — it
      // navigates away, so return before the second link).
      await page.locator(CUSTOMER_LINK).click({ timeout: 10000 });
      await page.waitForURL(/\/customers/, { timeout: 60000 });
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      expect(await docOverflow(page), 'customers landing overflow').toBeLessThanOrEqual(1);

      await page.goto(BASE + '/documents');
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      await page.locator(BMRS_LINK).click({ timeout: 10000 });
      await page.waitForURL(/\/bmrs/, { timeout: 60000 });
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      expect(await docOverflow(page), 'BMR landing overflow').toBeLessThanOrEqual(1);

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  test('tablet 768px and desktop 1280px — hub arrangement preserved, no redesign', async ({ browser }) => {
    test.setTimeout(240000);

    // Tablet 768: the md breakpoint returns the two-column hub, no table
    // appears, no overflow.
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
      await gotoDocuments(page);
      expect(await page.locator(CARDS).count(), 'two hub cards at tablet').toBe(2);
      expect(await page.locator('main table:visible').count(), 'still no table at tablet').toBe(0);
      const cols = await page.evaluate(() => {
        const g = document.querySelector('main .grid');
        return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : -1;
      });
      expect(cols, 'two-column hub at tablet (md breakpoint)').toBe(2);
      expect(await docOverflow(page), 'tablet overflow').toBeLessThanOrEqual(1);
      expect(cerrs).toEqual([]);
      expect(perrs).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'documents-hub-768.png'), fullPage: true });
      await ctx.close();
    }

    // Desktop 1280: hub geometry preserved, browse entries intact, no overflow.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await staffLogin(page);
      await gotoDocuments(page);
      expect(await page.locator(CARDS).count(), 'two hub cards at desktop').toBe(2);
      expect(await page.locator('main table:visible').count(), 'still no table at desktop').toBe(0);
      const cols = await page.evaluate(() => {
        const g = document.querySelector('main .grid');
        return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : -1;
      });
      expect(cols, 'two-column hub at desktop').toBe(2);
      await expect(page.locator(CUSTOMER_LINK), 'desktop Browse customers intact').toBeVisible();
      await expect(page.locator(BMRS_LINK), 'desktop Browse BMR accounts intact').toBeVisible();
      expect(await docOverflow(page), 'desktop overflow').toBeLessThanOrEqual(1);
      const inner = await page.locator('main *').evaluateAll((els) =>
        els.length === 0 ? 0 : Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth))
      );
      expect(inner, 'desktop inner overflow').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'documents-hub-1280.png'), fullPage: true });
      await ctx.close();
    }
  });
});
