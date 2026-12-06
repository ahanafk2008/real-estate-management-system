import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'bmrs-mobile', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile touch bar: the Customers remediation established
// min-h-[44px] for card titles + card Open actions and min-h-11 for header
// CTAs; the Installments remediation established min-h-11/min-w-11 for
// filter chips. /bmrs now follows those exact patterns.
const TOUCH = 44;
// Representative unbroken token: the same 80-char class the Ownership audit
// used to prove hidden-inner-overflow (user-typed names, long references and
// underscore-joined codes have no break opportunity).
const TOKEN_80 = 'X'.repeat(80);

// Pre-fix live snapshot (staff session, page 1, first 5 rows, captured before
// remediation from both the desktop table and the mobile cards — identical
// values). The listing shows Remaining + plots + status per BMR (contract /
// paid / progress live on the detail page, out of scope here); these exact
// displayed strings are the financial-display invariants for this surface.
const EXPECTED_FIRST_FIVE = [
  { bmr: 'BMR 316', remaining: '৳50,00,000', status: 'Active' },
  { bmr: 'BMR 315', remaining: '৳0', status: 'Cancelled' },
  { bmr: 'BMR 314', remaining: '৳1,36,000', status: 'Active' },
  { bmr: 'BMR 313', remaining: '৳0', status: 'Completed' },
  { bmr: 'BMR 312', remaining: '৳2,25,000', status: 'Active' },
];

// /bmrs rendering model: responsive split — desktop table (hidden lg:block,
// horizontally scrollable) + mobile cards (ul.lg:hidden). Scoped selectors
// below resolve inside that split only, so hidden desktop/mobile twins can
// never satisfy them.
const CARDS = 'main ul.lg\\:hidden li:visible';
const CARD_TITLE = (card: Locator) => card.getByRole('link', { name: /^BMR / });
const CARD_OPEN = (card: Locator) => card.getByRole('link', { name: 'Open' });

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

// ADMIN login with MFA — both roles hold normalOperations, so the listing
// (including New BMR) must render identically for STAFF and ADMIN.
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

async function gotoBmrs(page: Page, qs = '') {
  await page.goto(`${BASE}/bmrs${qs}`);
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('main h1'), 'BMR Accounts heading renders').toBeVisible({ timeout: 15000 });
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

test.describe('bmrs listing mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — cards readable, no overflow, wrapping, tap targets, errors`, async ({ browser }) => {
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
      await staffLogin(page);
      await gotoBmrs(page);

      // --- Responsive representation: mobile cards visible, desktop table
      // hidden (hard assertions scoped to :visible so a hidden twin can
      // never satisfy them).
      const cards = page.locator(CARDS);
      expect(await cards.count(), 'mobile BMR cards must render').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'desktop table hidden on mobile').toBe(0);
      // /bmrs owns no row action menus and no dialogs on entry (single Open
      // link per card) — assert the absence explicitly, never silently skip.
      expect(await page.locator('main [role="menu"]:visible').count(), 'no action menu on listing').toBe(0);
      expect(await page.locator('main [role="dialog"]:visible').count(), 'no dialog on listing entry').toBe(0);
      // /bmrs owns no sort controls (search + status chips only) — explicit.
      expect(await page.locator('main [aria-sort]:visible').count(), 'no sort control on listing').toBe(0);

      // --- Every meaningful desktop field stays represented on the card:
      // BMR number, customer, project, plots, remaining, status, Open.
      const firstText = (await cards.first().innerText()).replace(/\s+/g, ' ');
      for (const label of ['BMR', 'CUSTOMER', 'PROJECT', 'PLOTS', 'REMAINING', 'Open']) {
        expect(firstText, `card exposes ${label}`).toContain(label);
      }
      await expect(CARD_TITLE(cards.first()), 'card title link visible').toBeVisible();
      await expect(CARD_OPEN(cards.first()), 'card Open action visible').toBeVisible();

      // --- Financial-display invariants: exact pre-fix snapshot values.
      for (let i = 0; i < EXPECTED_FIRST_FIVE.length; i++) {
        const text = (await cards.nth(i).innerText()).replace(/\s+/g, ' ');
        expect(text, `card ${i} BMR number unchanged`).toContain(EXPECTED_FIRST_FIVE[i].bmr);
        expect(text, `card ${i} remaining unchanged`).toContain(EXPECTED_FIRST_FIVE[i].remaining);
        expect(text, `card ${i} status unchanged`).toContain(EXPECTED_FIRST_FIVE[i].status);
      }

      // --- No document overflow.
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);

      // --- No hidden inner overflow: every card, title link and metadata
      // cell must fit its own box (pre-fix: an 80-char BMR token measured
      // 734px scrollWidth inside a 181px title box at 320px — clipped by the
      // outer overflow-hidden container and unreachable).
      const inner = await page.locator(CARDS).evaluateAll((els) =>
        Math.max(
          0,
          ...els.slice(0, 8).flatMap((li) =>
            [li, ...Array.from(li.querySelectorAll('a, dd'))].map(
              (el) => (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth
            )
          )
        )
      );
      expect(inner, 'cards must not clip their content').toBeLessThanOrEqual(1);

      // --- Touch targets clear the 44px Meridian bar.
      const newBmr = page.locator('main a[href="/bmrs/new"]:visible');
      await expect(newBmr, 'New BMR visible').toBeVisible();
      const newBox = await touchBox(newBmr);
      expect(newBox.h, 'New BMR height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      const chips = page.locator('main a.filter-chip:visible');
      expect(await chips.count(), 'status filter chips render').toBe(3);
      for (let i = 0; i < await chips.count(); i++) {
        const box = await touchBox(chips.nth(i));
        expect(box.h, `filter chip ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `filter chip ${i} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }
      const sample = Math.min(5, await cards.count());
      for (let i = 0; i < sample; i++) {
        const titleBox = await touchBox(CARD_TITLE(cards.nth(i)));
        expect(titleBox.h, `card ${i} title height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        const openBox = await touchBox(CARD_OPEN(cards.nth(i)));
        expect(openBox.h, `card ${i} Open height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(openBox.w, `card ${i} Open width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }

      // --- Realistic long-content probes: an 80-char unbroken token in the
      // BMR title slot and in a metadata slot must wrap inside the viewport
      // (pre-fix the title slot clipped 553px at 320px). Slots are restored
      // afterwards so no test mutation persists.
      const longProbe = await page.evaluate((token: string) => {
        const li = document.querySelector('main ul.lg\\:hidden li') as HTMLElement | null;
        if (!li) return { ok: false as const, why: 'no card' };
        const vw = window.innerWidth;
        const title = li.querySelector(':scope > div > a') as HTMLElement | null;
        if (!title) return { ok: false as const, why: 'no title' };
        const origTitle = title.textContent;
        title.textContent = `BMR ${token}`;
        void document.body.offsetHeight;
        const titleRes = {
          overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          wraps: title.getBoundingClientRect().right <= vw + 1,
          inner: title.scrollWidth - title.clientWidth,
        };
        title.textContent = origTitle;
        const dd = li.querySelector('dd') as HTMLElement | null;
        let ddRes = null;
        if (dd) {
          const origDd = dd.textContent;
          dd.textContent = token;
          void document.body.offsetHeight;
          ddRes = {
            overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
            wraps: dd.getBoundingClientRect().right <= vw + 1,
            inner: dd.scrollWidth - dd.clientWidth,
          };
          dd.textContent = origDd;
        }
        void document.body.offsetHeight;
        return {
          ok: true as const,
          title: titleRes,
          dd: ddRes,
          final: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        };
      }, TOKEN_80);
      expect(longProbe.ok, 'card exposes probe slots').toBe(true);
      if (longProbe.ok) {
        expect(longProbe.title.overflow, 'title long token must not overflow').toBeLessThanOrEqual(1);
        expect(longProbe.title.wraps, 'title long token must wrap inside the viewport').toBe(true);
        expect(longProbe.title.inner, 'title long token must not clip inside its box').toBeLessThanOrEqual(1);
        expect(longProbe.dd?.overflow, 'metadata long token must not overflow').toBeLessThanOrEqual(1);
        expect(longProbe.dd?.wraps, 'metadata long token must wrap').toBe(true);
        expect(longProbe.dd?.inner, 'metadata long token must not clip').toBeLessThanOrEqual(1);
        expect(longProbe.final, 'slots restored after probe').toBeLessThanOrEqual(1);
      }
      if (w === 320 || w === 390) {
        await page.screenshot({ path: path.join(SHOTS, `bmrs-listing-${w}.png`), fullPage: true });
      }

      // --- Card navigation: Open reaches the BMR it names (done last — it
      // leaves /bmrs).
      const openHref = await CARD_OPEN(cards.first()).getAttribute('href');
      expect(openHref, 'Open targets a BMR route').toMatch(/^\/bmrs\/[0-9a-f-]{36}$/);
      await CARD_OPEN(cards.first()).click({ timeout: 10000 });
      await page.waitForURL(new RegExp(openHref!), { timeout: 60000 });
      expect(page.url(), 'Open navigates to the BMR detail').toContain(openHref!);
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  test('mobile 320px — search, status filter, empty state, pagination, invalid page', async ({ browser }) => {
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
    await staffLogin(page);
    await gotoBmrs(page);

    // --- SearchBar stays usable at 320px and its state persists in the URL.
    const search = page.locator('main form[role="search"] input:visible');
    await expect(search, 'search input usable').toBeVisible();
    const searchBox = await touchBox(search);
    expect(searchBox.w, 'search input keeps usable width at 320px').toBeGreaterThan(150);
    await search.fill('316');
    await search.press('Enter');
    await page.waitForURL(/q=316/, { timeout: 15000 });
    expect(await page.locator(CARDS).count(), 'search returns the matching card').toBeGreaterThanOrEqual(1);
    expect(
      ((await page.locator(CARDS).first().innerText()).replace(/\s+/g, ' ')),
      'search result names BMR 316'
    ).toContain('BMR 316');
    expect(await docOverflow(page), 'search overflow').toBeLessThanOrEqual(1);

    // --- Status filter chips navigate and persist state.
    await gotoBmrs(page);
    await page.locator('main a.filter-chip:visible', { hasText: 'Active' }).click();
    await page.waitForURL(/status=ACTIVE/, { timeout: 15000 });
    expect(await page.locator(CARDS).count(), 'active filter renders cards').toBeGreaterThanOrEqual(1);
    const activeUrl = page.url();
    expect(activeUrl, 'filter state persists in URL').toContain('status=ACTIVE');
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
    expect(page.url(), 'filter state survives reload').toContain('status=ACTIVE');
    expect(await docOverflow(page), 'filter overflow').toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, 'bmrs-filters-320.png'), fullPage: false });

    // --- Empty state (no match) stays readable with zero overflow.
    await gotoBmrs(page, '?q=zzz-no-such-bmr-zzz');
    await expect(
      page.locator('main').getByText('No BMR accounts found', { exact: false }).first(),
      'empty state renders'
    ).toBeVisible();
    expect(await docOverflow(page), 'empty-state overflow').toBeLessThanOrEqual(1);

    // --- Pagination: correct state, navigation works, invalid page clamps
    // server-side (ledger clampPageToTotal + result.page — pre-existing
    // backend guard, never a blank/error page).
    await gotoBmrs(page);
    const label = await page.locator('main nav p:visible').innerText();
    expect(label, 'result count + page state').toMatch(/\d+ results · page 1 of \d+/);
    const next = page.locator('main nav a:visible', { hasText: 'Next' });
    expect(await next.count(), 'Next renders on page 1').toBe(1);
    const nextBox = await touchBox(next.first());
    expect(nextBox.w, 'Next keeps usable width').toBeGreaterThan(30);
    await next.first().click();
    await page.waitForURL(/page=2/, { timeout: 15000 });
    expect(page.url(), 'page-2 state persists in URL').toContain('page=2');
    expect(await page.locator(CARDS).count(), 'page 2 renders cards').toBeGreaterThanOrEqual(1);
    expect(await docOverflow(page), 'page-2 overflow').toBeLessThanOrEqual(1);
    await gotoBmrs(page, '?page=9999');
    expect(await page.locator(CARDS).count(), 'out-of-range page clamps to results').toBeGreaterThanOrEqual(1);
    expect(await docOverflow(page), 'clamped-page overflow').toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOTS, 'bmrs-pagination-320.png'), fullPage: false });

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  // The create surface is a full wizard page (/bmrs/new), not a dialog.
  // Safe-mutation discipline: open the flow, search (read-only), exercise
  // validation + containment + Escape, then Back out — never submit.
  for (const w of [320, 390]) {
    test(`mobile ${w}px — create wizard contained, validation, no mutation`, async ({ browser }) => {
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
      await staffLogin(page);
      await page.goto(BASE + '/bmrs/new');
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('main h1'), 'Create BMR heading renders').toBeVisible({ timeout: 15000 });

      // --- Wizard card fully contained at both widths.
      expect(await docOverflow(page), 'wizard document overflow').toBe(0);
      const cardGeo = await page.evaluate(() => {
        const card = document.querySelector('main div.rounded-lg') as HTMLElement | null;
        if (!card) return null;
        const r = card.getBoundingClientRect();
        return { x: Math.round(r.x), right: Math.round(r.right), vw: window.innerWidth };
      });
      expect(cardGeo, 'wizard card renders').not.toBeNull();
      expect(cardGeo!.x, 'wizard card left').toBeGreaterThanOrEqual(-1);
      expect(cardGeo!.right, 'wizard card right').toBeLessThanOrEqual(w + 1);

      // --- Step-0 fields fit side by side; footer actions clear 44px and
      // validation gates progress (Continue disabled with no customer).
      const findInput = page.locator('main input[placeholder="Name, phone or ID"]:visible');
      await expect(findInput, 'customer search field visible').toBeVisible();
      const findBtn = page.getByRole('button', { name: 'Find' });
      await expect(findBtn, 'Find visible').toBeVisible();
      expect((await touchBox(findBtn)).h, 'Find height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
      expect(
        await page.getByRole('button', { name: 'Continue' }).isDisabled(),
        'Continue disabled with no customer'
      ).toBe(true);
      for (const name of ['Back', 'Continue'] as const) {
        expect((await touchBox(page.getByRole('button', { name }))).h, `${name} height ≥ 44`).toBeGreaterThanOrEqual(
          TOUCH
        );
      }

      // --- Mobile stepper disclosure expands without overflow.
      const stepper = page.locator('main button[aria-label^="Step"]:visible');
      await expect(stepper, 'stepper disclosure visible').toBeVisible();
      await stepper.click();
      expect(await page.locator('main ol li:visible').count(), 'stepper lists all steps').toBeGreaterThanOrEqual(3);
      expect(await docOverflow(page), 'stepper-expanded overflow').toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');

      // --- Customer search is read-only; selecting only fills local state.
      await findInput.fill('Jamal');
      await findBtn.click();
      const pick = page.locator('main ul li button:visible').first();
      await expect(pick, 'customer search returns a pickable row').toBeVisible({ timeout: 15000 });
      await pick.click();
      await expect(page.getByRole('button', { name: 'Continue' })).toBeEnabled();
      await page.getByRole('button', { name: 'Continue' }).click();

      // --- Step-1 project dropdown stays viewport-contained; Escape closes.
      const projectTrigger = page.getByRole('button', { name: 'Project', exact: true });
      await expect(projectTrigger, 'project trigger visible').toBeVisible();
      await projectTrigger.click();
      const listbox = page.locator('[role="listbox"]:visible');
      await expect(listbox, 'project listbox opens').toBeVisible({ timeout: 5000 });
      const lb = await listbox.boundingBox();
      expect(lb, 'project listbox renders').not.toBeNull();
      expect(lb!.x, 'listbox left').toBeGreaterThanOrEqual(-1);
      expect(lb!.x + lb!.width, 'listbox right').toBeLessThanOrEqual(w + 1);
      await page.keyboard.press('Escape');
      await expect(listbox, 'Escape closes project listbox').toBeHidden({ timeout: 5000 });
      expect(await docOverflow(page), 'wizard step-1 overflow').toBeLessThanOrEqual(1);
      if (w === 390) {
        await projectTrigger.click();
        await expect(listbox, 'project listbox reopens for shot').toBeVisible({ timeout: 5000 });
        await page.screenshot({ path: path.join(SHOTS, `bmrs-create-${w}.png`) });
        await page.keyboard.press('Escape');
      } else {
        await page.screenshot({ path: path.join(SHOTS, `bmrs-create-${w}.png`) });
      }

      // --- Back out without mutating: Previous returns to step 0, Back
      // triggers router.back() (dashboard here, since the test landed on
      // /bmrs/new directly). Either way the wizard is left and no BMR is
      // created by this test — Create BMR is never clicked.
      await page.getByRole('button', { name: 'Previous' }).click();
      await page.getByRole('button', { name: 'Back' }).click();
      await page.waitForURL(/\/(dashboard|bmrs)(\?|$)/, { timeout: 15000 });
      expect(page.url(), 'Back leaves the wizard without creating').not.toContain('/bmrs/new');

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  test('admin 320px — same listing, New BMR visible, no extra actions', async ({ browser }) => {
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
    await gotoBmrs(page);
    expect(await docOverflow(page), 'admin document overflow').toBeLessThanOrEqual(1);
    expect(await page.locator(CARDS).count(), 'admin cards render').toBeGreaterThanOrEqual(1);
    // Both roles hold normalOperations: New BMR renders for ADMIN too, with
    // no role-gated destructive control on the listing.
    await expect(page.locator('main a[href="/bmrs/new"]:visible'), 'admin New BMR visible').toBeVisible();
    expect(
      await page.locator('main [role="menu"]:visible').count(),
      'no admin-only menu on listing'
    ).toBe(0);
    const adminText = (await page.locator(CARDS).first().innerText()).replace(/\s+/g, ' ');
    expect(adminText, 'admin sees same first card').toContain(EXPECTED_FIRST_FIVE[0].bmr);
    expect(adminText, 'admin sees same remaining').toContain(EXPECTED_FIRST_FIVE[0].remaining);
    expect((await touchBox(page.locator('main a[href="/bmrs/new"]:visible'))).h, 'admin New BMR height ≥ 44').toBeGreaterThanOrEqual(
      TOUCH
    );

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  test('tablet 768px and desktop 1280px — layout preserved, values unchanged', async ({ browser }) => {
    test.setTimeout(180000);

    // Tablet 768: same card split as phones (breakpoint is lg), no overflow.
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
      await gotoBmrs(page);
      expect(await page.locator(CARDS).count(), 'tablet cards render').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), 'still no table at tablet').toBe(0);
      expect(await docOverflow(page), 'tablet overflow').toBeLessThanOrEqual(1);
      await expect(page.locator('main a[href="/bmrs/new"]:visible'), 'tablet New BMR visible').toBeVisible();
      expect(cerrs).toEqual([]);
      expect(perrs).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'bmrs-listing-768.png'), fullPage: true });
      await ctx.close();
    }

    // Desktop 1280: original table layout preserved with identical values,
    // cards hidden, toolbar intact, overflow 0.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await staffLogin(page);
      await gotoBmrs(page);
      const table = page.locator('main table:visible');
      await expect(table, 'desktop table renders').toBeVisible();
      expect(await page.locator(CARDS).count(), 'desktop hides mobile cards').toBe(0);
      await expect(page.locator('main a[href="/bmrs/new"]:visible'), 'desktop New BMR preserved').toBeVisible();
      await expect(
        page.locator('main form[role="search"] input:visible'),
        'desktop search preserved'
      ).toBeVisible();
      expect(await page.locator('main a.filter-chip:visible').count(), 'desktop chips preserved').toBe(3);
      const rows = await page.locator('main table tbody tr:visible').evaluateAll((trs) =>
        trs.slice(0, 5).map((tr) => {
          const tds = Array.from(tr.querySelectorAll('td'));
          return {
            bmr: (tds[0]?.textContent ?? '').replace(/\s+/g, ' ').trim(),
            remaining: (tds[4]?.textContent ?? '').replace(/\s+/g, '').trim(),
            status: (tds[5]?.textContent ?? '').replace(/\s+/g, ' ').trim(),
          };
        })
      );
      expect(rows.length, 'desktop table exposes rows').toBe(5);
      for (let i = 0; i < EXPECTED_FIRST_FIVE.length; i++) {
        expect(rows[i].bmr, `desktop row ${i} BMR unchanged`).toContain(EXPECTED_FIRST_FIVE[i].bmr);
        expect(
          rows[i].remaining.replace(/[,\s]/g, ''),
          `desktop row ${i} remaining unchanged`
        ).toContain(EXPECTED_FIRST_FIVE[i].remaining.replace(/[,\s]/g, ''));
        expect(rows[i].status, `desktop row ${i} status unchanged`).toContain(EXPECTED_FIRST_FIVE[i].status);
      }
      const wrap = await page.evaluate(() => {
        const t = document.querySelector('main table');
        const w = t?.closest('div[class*="overflow"]') as HTMLElement | null;
        return w ? { sw: w.scrollWidth, cw: w.clientWidth } : null;
      });
      expect(wrap, 'desktop table wrapper measured').not.toBeNull();
      expect(wrap!.sw - wrap!.cw, 'desktop table fits its wrapper').toBeLessThanOrEqual(1);
      expect(await docOverflow(page), 'desktop overflow').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'bmrs-listing-1280.png'), fullPage: true });
      await ctx.close();
    }
  });
});
