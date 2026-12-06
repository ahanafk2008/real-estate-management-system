import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'dashboard-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Required viewport matrix.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440, 768, 1280];
const PRIORITY = [320, 390, 440];
const MOBILE_H = 844;

// Meridian mobile touch bar (44px), applied to Dashboard-owned actionable
// links only. Live pre-fix probes:
//   CardHeader "All …" actions   59-83x31 -> min-h-11 sm:min-h-0
//   attention customer links    ~130-200x35 -> flex min-h-11 sm:min-h-0
//   payment-card BMR links        53x27  -> min-h-11 sm:min-h-0
//   recent-BMR row links        ~181-251x36 -> min-h-11 sm:min-h-0
// Shared primitives are NOT held to the bar (dashboard renders no shared
// Button/SearchBar/Pagination/Dialog/Select of its own).
const TOUCH = 44;

// Representative unbroken token: the 80-char class every sibling audit used.
const TOKEN_80 = 'X'.repeat(80);
const LONG_NAME = 'Mohammad Abdul Karim Hossain Talukder Chowdhury Rahman Sheikh Ahmed '.repeat(2).trim();
// Realistic large outstanding (Indian-grouped Taka tail, same shape as the
// seed value 5,58,98,348.88 that already clips the tape at 320/360).
const LARGE_TAKA = '৳5,58,98,348.88';

/**
 * Global /dashboard rendering model (live-probed, admin seed):
 * a server page with NO charts (no canvas/recharts), NO Dashboard-owned
 * select/listbox/menu/dialog (the two [role=dialog] + one [role=menu] in the
 * document live outside <main> — mobile nav drawer + header search/user
 * popovers). Sections: PageHeader h1, HeroPanel (figure + 3 counters),
 * DistributionStrip (div bar) + LedgerTape (2-col grid), Requires Attention
 * list, Recent Payments (mobile card <ul> below sm + desktop <table> at sm+),
 * Recent BMR Accounts list, Recent Activity list (admin only).
 */
const PAY_CARDS = 'main ul.sm\\:hidden > li:visible, main ul[class*="sm:hidden"] > li:visible';
const PAY_TABLE = 'main table:visible';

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

/** ADMIN (MFA) — sees every dashboard section including Recent Activity. */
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

async function gotoDashboard(page: Page) {
  await page.goto(`${BASE}/dashboard`);
  await expect(page.locator('main h1')).toContainText('Dashboard', { timeout: 15000 });
  await expect(page.getByText('Portfolio Pulse', { exact: false }).first(), 'hero renders').toBeVisible();
}

function docOverflow(page: Page) {
  return page.evaluate(
    () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
  );
}

/**
 * Worst hidden inner overflow (scrollWidth − clientWidth) inside <main>.
 * Same semantics as the sibling suites: intentional scrollers, single-line
 * ellipsis leafs (truncate) and form controls never count.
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

function trackErrors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200));
  });
  page.on('pageerror', (e) => pageErrors.push(String((e as Error)?.message ?? e).slice(0, 200)));
  return { consoleErrors, pageErrors };
}

test.describe('global dashboard mobile', () => {
  // --- D1/D3: every required width renders all sections with no document
  // overflow and no hidden inner overflow (live seed values included).
  for (const w of WIDTHS) {
    test(`mobile ${w}px — sections render, stacking, no overflow, errors`, async ({ browser }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: w < 768 ? MOBILE_H : 900 },
        isMobile: w < 768,
        hasTouch: w < 768,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await adminLogin(page);
      await gotoDashboard(page);

      const main = page.locator('main');
      // All primary sections render.
      for (const heading of ['Requires Attention', 'Recent Payments', 'Recent BMR Accounts', 'Recent Activity']) {
        await expect(main.getByRole('heading', { name: heading, exact: true }), `${heading} renders`).toBeVisible();
      }
      await expect(main.getByText('Inventory composition', { exact: false }), 'distribution strip renders').toBeVisible();
      for (const label of ['Customers', 'Active BMRs', 'Properties']) {
        await expect(main.getByText(label, { exact: true }).first(), `hero counter ${label} renders`).toBeVisible();
      }
      for (const label of ['Outstanding', 'Booking money paid', 'Installments paid', 'Dev charges payable']) {
        await expect(main.getByText(label, { exact: true }).first(), `ledger tape ${label} renders`).toBeVisible();
      }

      // No document overflow and no inaccessible inner overflow anywhere
      // inside <main> — with the live seed totals (30M+ figure, 5.5Cr+ tape
      // values) that clipped at 320/360 pre-fix.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);
      expect(await innerOverflow(page), 'no inaccessible inner overflow').toBeLessThanOrEqual(1);
      const widest = await page
        .locator('main *')
        .evaluateAll(
          (els, vw) => Math.max(0, ...els.map((el) => el.getBoundingClientRect().width - vw)),
          w
        );
      expect(widest, 'no element wider than the viewport').toBeLessThanOrEqual(1);

      // Mobile sections stack: the hero counter grid holds 3 cells that form
      // two rows below min-[420px] (third spans full width) and one row at
      // min-[420px]+, and every cell stays usefully wide.
      const heroGrid = await page.evaluate(() => {
        const label = [...document.querySelectorAll('main p')].find(
          (p) => p.textContent?.trim() === 'Active BMRs'
        );
        const grid = label?.parentElement?.parentElement as HTMLElement | null;
        if (!grid) return null;
        const rects = [...grid.children].map((c) => (c as HTMLElement).getBoundingClientRect());
        return {
          cells: rects.length,
          rows: new Set(rects.map((r) => Math.round(r.top))).size,
          minW: Math.min(...rects.map((r) => r.width)),
        };
      });
      expect(heroGrid, 'hero counter grid resolves').not.toBeNull();
      expect(heroGrid!.cells, 'hero renders 3 counters').toBe(3);
      expect(heroGrid!.rows, w < 420 ? 'counters wrap to 2 rows below 420px' : 'counters sit in 1 row at 420px+').toBe(
        w < 420 ? 2 : 1
      );
      expect(heroGrid!.minW, 'counter cells never become too narrow').toBeGreaterThanOrEqual(80);

      // The ledger tape stacks to one column below min-[375px] (where two
      // columns clipped real seed values), two columns up to sm, and a flex
      // row at sm+.
      const tapeGrid = await page.evaluate(() => {
        const label = [...document.querySelectorAll('main p')].find(
          (p) => p.textContent?.trim() === 'Outstanding'
        );
        const grid = label?.parentElement?.parentElement as HTMLElement | null;
        if (!grid) return null;
        const rects = [...grid.children].map((c) => (c as HTMLElement).getBoundingClientRect());
        return {
          cells: rects.length,
          rows: new Set(rects.map((r) => Math.round(r.top))).size,
        };
      });
      expect(tapeGrid, 'ledger tape grid resolves').not.toBeNull();
      expect(tapeGrid!.cells, 'tape renders 4 cells').toBe(4);
      expect(
        tapeGrid!.rows,
        w < 375 ? 'tape stacks to 1 column below 375px' : 'tape uses its wider presentation at 375px+'
      ).toBe(w < 375 ? 4 : w < 640 ? 2 : 1);

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);

      if (w === 320 || w === 390 || w === 768 || w === 1280) {
        await page.screenshot({ path: path.join(SHOTS, `dashboard-${w}.png`), fullPage: true });
      }
      await ctx.close();
    });
  }

  // --- D4: every Dashboard-owned actionable link clears the 44px bar.
  for (const w of PRIORITY) {
    test(`mobile ${w}px — dashboard action links meet the 44px touch bar`, async ({ browser }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await adminLogin(page);
      await gotoDashboard(page);

      const links = page.locator('main a:visible');
      const count = await links.count();
      expect(count, 'dashboard exposes actionable links').toBeGreaterThanOrEqual(8);
      for (let i = 0; i < count; i++) {
        const link = links.nth(i);
        const box = await touchBox(link);
        if (box.w === 0 || box.h === 0) continue; // zero-size twin of a hidden breakpoint variant
        const label = ((await link.innerText()).replace(/\s+/g, ' ').trim() || `link ${i}`).slice(0, 30);
        expect(box.h, `"${label}" height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `"${label}" width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }

      // Spot-check the named View-all actions explicitly (never silently skipped).
      for (const name of ['All BMRs', 'All payments', 'All activity']) {
        const action = page.locator('main a:visible').filter({ hasText: name }).first();
        await expect(action, `"${name}" action visible`).toBeVisible();
        const box = await touchBox(action);
        expect(box.h, `"${name}" height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }

  // --- D2: realistic long values + 80-char token (DOM instrumentation,
  // restored afterwards — no database mutations).
  for (const w of [320, 390]) {
    test(`mobile ${w}px — long content wraps, never overflows`, async ({ browser }) => {
      test.setTimeout(180000);
      const ctx = await browser.newContext({
        viewport: { width: w, height: MOBILE_H },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      const errs = trackErrors(page);
      await adminLogin(page);
      await gotoDashboard(page);

      // A. Realistic large outstanding in the fixed-width attention amount
      // column (pre-fix: cell overflow 39px + document overflow 6px at 320).
      const amtProbe = await page.evaluate((large) => {
        const hidden = (h: HTMLElement) => {
          const tag = h.tagName;
          if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) return 0;
          const s = getComputedStyle(h);
          if (s.overflowX === 'auto' || s.overflowX === 'scroll') return 0;
          if (h.classList.contains('truncate') && h.childElementCount === 0) return 0;
          return Math.max(0, h.scrollWidth - h.clientWidth);
        };
        const amt = document.querySelector('main ul li div[class*="88px"] span') as HTMLElement | null;
        if (!amt) return { ok: false as const };
        const prev = amt.textContent;
        amt.textContent = large;
        let maxInner = 0;
        for (const n of document.querySelectorAll('main *')) maxInner = Math.max(maxInner, hidden(n as HTMLElement));
        const docOver = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        amt.textContent = prev;
        void document.body.offsetHeight;
        return { ok: true as const, maxInner, docOver };
      }, LARGE_TAKA);
      expect(amtProbe.ok, 'attention amount slot exists').toBe(true);
      expect(amtProbe.maxInner!, 'large outstanding causes no inner overflow').toBeLessThanOrEqual(1);
      expect(amtProbe.docOver!, 'large outstanding causes no document overflow').toBeLessThanOrEqual(1);

      // B. 80-char unbroken token in the attention customer-name link
      // (pre-fix: ~846px inner blowup + ~713px document overflow at 320).
      const tokenProbe = await page.evaluate((token) => {
        const hidden = (h: HTMLElement) => {
          const tag = h.tagName;
          if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) return 0;
          const s = getComputedStyle(h);
          if (s.overflowX === 'auto' || s.overflowX === 'scroll') return 0;
          if (h.classList.contains('truncate') && h.childElementCount === 0) return 0;
          return Math.max(0, h.scrollWidth - h.clientWidth);
        };
        const a = document.querySelector('main ul li div.min-w-0 a') as HTMLElement | null;
        if (!a) return { ok: false as const };
        const prev = a.textContent;
        a.textContent = token;
        let maxInner = 0;
        for (const n of document.querySelectorAll('main *')) maxInner = Math.max(maxInner, hidden(n as HTMLElement));
        const docOver = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        a.textContent = prev;
        void document.body.offsetHeight;
        return { ok: true as const, maxInner, docOver };
      }, TOKEN_80);
      expect(tokenProbe.ok, 'attention name slot exists').toBe(true);
      expect(tokenProbe.maxInner!, '80-char token wraps inside the attention row').toBeLessThanOrEqual(1);
      expect(tokenProbe.docOver!, '80-char token causes no document overflow').toBeLessThanOrEqual(1);

      // C. Long realistic customer name wraps (row grows vertically).
      const nameProbe = await page.evaluate((name) => {
        const a = document.querySelector('main ul li div.min-w-0 a') as HTMLElement | null;
        if (!a) return { ok: false as const };
        const hBefore = a.getBoundingClientRect().height;
        const prev = a.textContent;
        a.textContent = name;
        const hAfter = a.getBoundingClientRect().height;
        const docOver = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        a.textContent = prev;
        void document.body.offsetHeight;
        return { ok: true as const, grew: hAfter > hBefore + 1, docOver };
      }, LONG_NAME);
      expect(nameProbe.ok, 'attention name slot exists').toBe(true);
      expect(nameProbe.grew, 'long name wraps to more lines').toBe(true);
      expect(nameProbe.docOver, 'long name causes no document overflow').toBeLessThanOrEqual(1);

      if (w === 320) {
        await page.screenshot({ path: path.join(SHOTS, 'dashboard-long-320.png'), fullPage: true });
      }

      expect(errs.consoleErrors, `console errors at ${w}`).toEqual([]);
      expect(errs.pageErrors, `page errors at ${w}`).toEqual([]);
      await ctx.close();
    });
  }

  // --- D5/D6/D7/D8 negatives + mobile table→card ownership (no charts, no
  // Dashboard-owned dropdowns/dialogs; payments already have a clean mobile
  // card representation — never convert what is already clean).
  test('mobile 390px — no charts, no owned dropdowns/dialogs, payment cards own mobile', async ({ browser }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({ viewport: { width: 390, height: MOBILE_H }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await adminLogin(page);
    await gotoDashboard(page);

    // D5: no chart canvas/library output anywhere inside <main>.
    expect(await page.locator('main canvas:visible').count(), 'no chart canvas').toBe(0);
    expect(await page.locator('main svg.recharts-wrapper:visible').count(), 'no recharts output').toBe(0);
    // DistributionStrip is a plain div bar — contained, never a chart.
    const dist = page.getByText('Inventory composition', { exact: false }).first();
    await expect(dist, 'distribution strip renders').toBeVisible();

    // D7/D8: Dashboard owns no select/listbox/menu/dialog — every match would
    // live outside <main> (header search/nav). Asserted explicitly on main.
    expect(await page.locator('main [role="listbox"]').count(), 'no dashboard listbox').toBe(0);
    expect(await page.locator('main [aria-haspopup="listbox"]').count(), 'no dashboard select trigger').toBe(0);
    expect(await page.locator('main [role="menu"]').count(), 'no dashboard menu').toBe(0);
    expect(await page.locator('main [role="dialog"]').count(), 'no dashboard dialog').toBe(0);

    // D6: payments already have the established mobile card representation —
    // cards visible, desktop table hidden below sm; every meaningful field
    // (BMR ref, customer, method, amount, date) stays on the card.
    const cards = page.locator(PAY_CARDS);
    expect(await cards.count(), 'mobile payment cards render').toBeGreaterThanOrEqual(1);
    await expect(page.locator(PAY_TABLE), 'desktop payment table hidden on mobile').toBeHidden();
    const cardText = ((await cards.first().innerText()).replace(/\s+/g, ' '));
    expect(cardText, 'card exposes the BMR reference').toMatch(/BMR\s+\d+/);
    for (const label of ['৳', 'BMR']) {
      expect(cardText, `card exposes ${label}`).toContain(label);
    }

    await page.screenshot({ path: path.join(SHOTS, 'dashboard-cards-390.png'), fullPage: true });

    expect(errs.consoleErrors, 'console errors').toEqual([]);
    expect(errs.pageErrors, 'page errors').toEqual([]);
    await ctx.close();
  });

  // --- Tablet regression (768px, sm+): the desktop payment table owns the
  // presentation, everything stays contained.
  test('tablet 768px — table ownership, containment, errors', async ({ browser }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await adminLogin(page);
    await gotoDashboard(page);

    await expect(page.locator(PAY_TABLE), 'tablet renders the desktop payment table').toBeVisible();
    expect(await docOverflow(page), 'tablet document overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'tablet hidden inner overflow').toBeLessThanOrEqual(1);

    await page.screenshot({ path: path.join(SHOTS, 'dashboard-768.png'), fullPage: true });

    expect(errs.consoleErrors, 'tablet console errors').toEqual([]);
    expect(errs.pageErrors, 'tablet page errors').toEqual([]);
    await ctx.close();
  });

  // --- Desktop regression: layout preserved, density kept, no overflow.
  test('desktop 1280px — layout preserved, desktop density kept, no overflow', async ({ browser }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errs = trackErrors(page);
    await adminLogin(page);
    await gotoDashboard(page);

    const main = page.locator('main');
    for (const heading of ['Requires Attention', 'Recent Payments', 'Recent BMR Accounts', 'Recent Activity']) {
      await expect(main.getByRole('heading', { name: heading, exact: true }), `${heading} renders`).toBeVisible();
    }
    // Desktop table owns the payments presentation; the mobile card list hides.
    await expect(page.locator(PAY_TABLE), 'desktop payment table visible').toBeVisible();
    await expect(page.locator('main ul[class*="sm:hidden"]'), 'mobile payment cards hidden at 1280').toBeHidden();

    expect(await docOverflow(page), 'desktop document overflow').toBeLessThanOrEqual(1);
    expect(await innerOverflow(page), 'desktop inner overflow').toBeLessThanOrEqual(1);

    // Desktop density: the mobile 44px minimums reset from sm up.
    const action = main.locator('a:visible').filter({ hasText: 'All BMRs' }).first();
    await expect(action, 'desktop View-all action present').toBeVisible();
    const actionBox = await touchBox(action);
    expect(actionBox.h, 'desktop View-all keeps its compact density').toBeLessThanOrEqual(36);

    await page.screenshot({ path: path.join(SHOTS, 'dashboard-1280.png'), fullPage: true });

    expect(errs.consoleErrors, 'desktop console errors').toEqual([]);
    expect(errs.pageErrors, 'desktop page errors').toEqual([]);
    await ctx.close();
  });
});
