import { test, expect, type Page, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = 'http://localhost:3000';
const ROOT = 'e:\\real-estate-management-system';
const SHOTS = path.join(ROOT, 'tests', 'mobile-activity-audit', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Full required viewport matrix.
const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const MOBILE_H = 844;
// Meridian mobile touch bar: the Dev / Registration Charges remediations
// established min-h/min-w of 44px for card titles and card row actions. The
// BMR Activity entity links are the tab's only tappable record controls, so
// they are held to the same bar.
const TOUCH = 44;
// Representative unbroken token: the same 80-char class the Ownership audit
// used to prove hidden-inner-overflow (user-typed notes, long references and
// underscore-joined codes such as REGISTRATION_FEE have no break opportunity).
const TOKEN_80 = 'X'.repeat(80);

// ACTIVE BMR with a rich timeline (payments, refunds, charges, plot links)
// including Changed rows whose real stored values (REGISTRATION_FEE →
// REGISTRATION_FEE) overflowed a 192px box by 54px at 320px pre-fix.
const BMR = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests', 'mobile-refunds-audit', '_bmr.json'), 'utf8')
).bmrId as string;
// COMPLETED BMR holding one dev charge + one registration charge — the
// negative control for the shared component surface.
const CONTROL_BMR = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests', 'mobile-refunds-audit', '_control-bmr.json'), 'utf8')
).bmrId as string;

// BMR Activity rendering model: a grouped feed (day sections → icon rows),
// not a table and not a connector timeline. The child combinator keeps the
// nested Changed value items (li inside the row's own ul) out of the row set.
// Scoped selectors below resolve inside that feed only, so hidden desktop
// twins can never satisfy them.
const ROWS = 'main section > ul > li:visible';
const ENTITY_LINKS = `${ROWS} a[class*="min-h-"]:visible`;
const CHANGED_BOXES = `${ROWS} div[class*="max-w-md"]:visible`;
const CHANGED_ITEMS = `${CHANGED_BOXES} li:visible`;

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

// ADMIN login with MFA — the Activity tab is read-only for both roles, so
// STAFF/ADMIN parity (same timeline, no extra action) must hold.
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

async function gotoActivity(page: Page, bmr: string) {
  await page.goto(`${BASE}/bmrs/${bmr}?tab=audit`);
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

test.describe('bmr activity mobile', () => {
  for (const w of WIDTHS) {
    test(`mobile ${w}px — feed readable, no overflow, wrapping, tap targets, errors`, async ({ browser }) => {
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
      await gotoActivity(page, BMR);

      // --- Responsive layout: the Activity feed is visible (hard assertions,
      // scoped to :visible so a hidden desktop twin can never satisfy them).
      await expect(
        page.locator('main').getByText('Every recorded action on this BMR', { exact: false }).first(),
        'activity card description visible'
      ).toBeVisible();
      const rows = page.locator(ROWS);
      expect(await rows.count(), 'activity feed must render entries').toBeGreaterThanOrEqual(1);
      // The BMR Activity surface is a feed, not a table (D1 N/A by
      // construction) — assert exactly that inside the feed scope.
      expect(await page.locator(`main section table:visible`).count(), 'no desktop table in the feed').toBe(0);
      // Day grouping, actor/action line, timestamp and entity facts stay
      // accessible on the phone.
      await expect(page.locator('main section > p:visible').first(), 'day-group header visible').toBeVisible();
      const firstText = (await rows.first().innerText()).replace(/\s+/g, ' ');
      expect(firstText.length, 'feed row exposes activity facts').toBeGreaterThan(10);
      // The BMR Activity tab owns no filters, date controls, type selectors,
      // pagination or search (those live on the global /activity page, which
      // is out of scope) — assert the absence explicitly, never silently skip.
      expect(await page.locator('main section input:visible').count(), 'no filter input on BMR activity').toBe(0);
      expect(await page.locator('main section select:visible').count(), 'no type selector on BMR activity').toBe(0);
      // The BMR Activity tab owns no dialogs (the one visible page-level
      // dialog is the mobile nav drawer chrome outside <main>) — assert the
      // absence inside the main column explicitly, never silently skip.
      expect(
        await page.locator('main [role="dialog"]:visible').count(),
        'no activity dialog on entry'
      ).toBe(0);

      // No horizontal document overflow (pre-fix: 10px at 320px from the
      // Changed rows' real REGISTRATION_FEE values).
      expect(await docOverflow(page), 'document overflow').toBeLessThanOrEqual(1);

      // No hidden inner overflow: every Changed row's scrollWidth must fit its
      // clientWidth (pre-fix: 246px scrollWidth in a 192px box = 54px of
      // clipped, unreachable value text at 320px; 14px at 360px).
      const inner = await page.locator(CHANGED_ITEMS).evaluateAll((els) =>
        Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth))
      );
      expect(inner, 'changed rows must not clip their values').toBeLessThanOrEqual(1);

      // --- Timeline geometry: markers stay aligned, content never overlaps
      // the icon, and every Changed box stays viewport-contained.
      const geo = await page.locator(ROWS).evaluateAll((els, vw) => {
        let iconX: number | null = null;
        let aligned = true;
        let overlap = false;
        for (const li of els.slice(0, 12)) {
          const icon = li.querySelector('span[class*="rounded-full"]') as HTMLElement | null;
          const body = li.querySelector('div.min-w-0') as HTMLElement | null;
          if (!icon || !body) return { ok: false as const };
          const ir = icon.getBoundingClientRect();
          const br = body.getBoundingClientRect();
          if (iconX === null) iconX = Math.round(ir.left);
          else if (Math.abs(Math.round(ir.left) - iconX) > 2) aligned = false;
          if (br.left < ir.right - 1) overlap = true;
        }
        const boxes = Array.from(document.querySelectorAll('main section ul li div[class*="max-w-md"]')) as HTMLElement[];
        const contained = boxes.every((b) => {
          const r = b.getBoundingClientRect();
          return r.left >= -1 && r.right <= vw + 1;
        });
        return { ok: true as const, aligned, overlap, contained };
      }, w);
      expect(geo.ok, 'feed rows expose icon + body').toBe(true);
      if (geo.ok) {
        expect(geo.aligned, 'markers stay aligned').toBe(true);
        expect(geo.overlap, 'content must not overlap markers').toBe(false);
        expect(geo.contained, 'changed boxes stay viewport-contained').toBe(true);
      }

      // --- Touch targets: every visible entity link (the tab's only
      // tappable record controls; pre-fix they measured 51×19px) clears the
      // 44px Meridian bar. Scoped to the feed so chrome links cannot match.
      const links = page.locator(ENTITY_LINKS);
      expect(await links.count(), 'feed entity links render').toBeGreaterThanOrEqual(1);
      for (let i = 0; i < await links.count(); i++) {
        const box = await touchBox(links.nth(i));
        expect(box.h, `entity link ${i} height ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
        expect(box.w, `entity link ${i} width ≥ 44`).toBeGreaterThanOrEqual(TOUCH);
      }

      // --- Realistic long-content probes: an 80-char unbroken token in each
      // user-generated slot must wrap inside the viewport (pre-fix each slot
      // forced 296–491px of document overflow at 320/390px). Slots are
      // restored afterwards so no test mutation persists.
      const longProbe = await page.evaluate((token: string) => {
        const row = document.querySelector('main section ul li div.min-w-0') as HTMLElement | null;
        if (!row) return { ok: false as const, why: 'no row' };
        const vw = window.innerWidth;
        const results: Record<string, { overflow: number; wraps: boolean }> = {};
        const check = (el: HTMLElement) => {
          void document.body.offsetHeight;
          return {
            overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
            wraps: el.getBoundingClientRect().right <= window.innerWidth + 1,
          };
        };
        // Actor/action line.
        const actorP = row.querySelector('p') as HTMLElement | null;
        let actorProbe: HTMLElement | null = null;
        if (actorP) {
          actorProbe = document.createElement('span');
          actorProbe.textContent = token;
          actorP.appendChild(actorProbe);
          results.actor = check(actorProbe);
        }
        // Entity label (inner span — the flex item that may shrink).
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
        // Summary slot (real class copy when present).
        const sumSel = row.querySelector('p.mt-1') as HTMLElement | null;
        const sumProbe = document.createElement('p');
        sumProbe.className = sumSel ? sumSel.className : 'mt-1 break-words text-[12.5px]';
        sumProbe.textContent = `Probe summary ${token} end`;
        row.appendChild(sumProbe);
        results.summary = check(sumProbe);
        // Changed value slot.
        const changedLi = row.querySelector('div[class*="max-w-md"] li') as HTMLElement | null;
        if (changedLi) {
          const cProbe = document.createElement('span');
          cProbe.textContent = token;
          changedLi.appendChild(cProbe);
          results.changed = check(cProbe);
          cProbe.remove();
        }
        // Cleanup (entity span text was already restored).
        if (actorProbe) actorProbe.remove();
        if (entProbe) entProbe.remove();
        sumProbe.remove();
        void document.body.offsetHeight;
        results.final = {
          overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          wraps: true,
        };
        return { ok: true as const, vw, results };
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
        await page.screenshot({ path: path.join(SHOTS, `activity-mobile-${w}.png`), fullPage: true });
      }

      // Every feed entity link navigates to the record it names (done last —
      // it leaves the BMR page, like the refunds card-navigation assertion).
      const firstLink = links.first();
      await expect(firstLink, 'first entity link visible').toBeVisible();
      const href = await firstLink.getAttribute('href');
      expect(href, 'entity link targets a record route').toMatch(
        /^\/(bmrs\/[0-9a-f-]{36}|customers\/[0-9a-f-]{36}|properties\/[0-9a-f-]{36}|financial\/payments\/[0-9a-f-]{36}|land-registration\/[0-9a-f-]{36})$/
      );
      await firstLink.click({ timeout: 10000 });
      await page.waitForURL(new RegExp(`${href}$`), { timeout: 60000 });
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      expect(await docOverflow(page), 'detail page overflow').toBeLessThanOrEqual(1);

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // Framing chrome around the feed (already audited): the mobile section
  // listbox and the shared BMR action menu must stay viewport-contained at
  // the narrowest important width (320) and the primary phone width (390).
  for (const w of [320, 390]) {
    test(`mobile ${w}px — section dropdown + action menu containment`, async ({ browser }) => {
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
      await gotoActivity(page, BMR);

      const trigger = page.getByRole('button', { name: 'BMR section' });
      await expect(trigger, 'section trigger visible').toBeVisible();
      await trigger.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list, 'section listbox opens').toBeVisible({ timeout: 5000 });
      const lb = await list.boundingBox();
      expect(lb, 'section listbox renders').not.toBeNull();
      expect(lb!.x, 'listbox left').toBeGreaterThanOrEqual(-1);
      expect(lb!.x + lb!.width, 'listbox right').toBeLessThanOrEqual(w + 1);
      await page.keyboard.press('Escape');
      await expect(list, 'Escape closes section listbox').toBeHidden({ timeout: 5000 });

      const more = page.getByRole('button', { name: /More/ }).first();
      await more.scrollIntoViewIfNeeded();
      await expect(more).toBeVisible();
      await more.click({ timeout: 5000 });
      const menu = page.locator('.popover[data-open="true"]:visible').first();
      await expect(menu, 'action menu opens').toBeVisible({ timeout: 5000 });
      await page.waitForTimeout(400);
      const mb = await menu.boundingBox();
      expect(mb!.x, 'menu left').toBeGreaterThanOrEqual(-1);
      expect(mb!.x + mb!.width, 'menu right').toBeLessThanOrEqual(w + 1);
      if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'activity-action-menu-390.png') });
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'activity-action-menu-320.png') });
      await page.mouse.click(4, 400);
      await expect(menu, 'outside click closes the action menu').toBeHidden({ timeout: 5000 });

      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await ctx.close();
    });
  }

  // STAFF/ADMIN parity: the Activity tab is read-only for both roles — the
  // same feed renders, with no role-gated mutation control appearing.
  test('admin 320px — same readable feed, no extra activity actions', async ({ browser }) => {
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
    await gotoActivity(page, BMR);
    expect(await docOverflow(page)).toBeLessThanOrEqual(1);
    expect(await page.locator(ROWS).count(), 'admin feed renders').toBeGreaterThanOrEqual(1);
    expect(
      await page.locator('main section button:visible').count(),
      'no mutation control inside the activity feed'
    ).toBe(0);
    const adminLinks = page.locator(ENTITY_LINKS);
    expect(await adminLinks.count(), 'admin feed entity links render').toBeGreaterThanOrEqual(1);
    expect((await touchBox(adminLinks.first())).h, 'admin entity link height ≥ 44').toBeGreaterThanOrEqual(TOUCH);
    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });

  test('tablet 768px and desktop 1280px — layout preserved, no redesign', async ({ browser }) => {
    test.setTimeout(180000);

    // Tablet 768: same feed (no desktop table appears), no overflow.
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
      await gotoActivity(page, BMR);
      expect(await page.locator(ROWS).count(), 'tablet feed renders').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main section table:visible').count(), 'still no table at tablet').toBe(0);
      expect(await docOverflow(page), 'tablet overflow').toBeLessThanOrEqual(1);
      await expect(page.getByRole('button', { name: 'BMR section' })).toBeVisible();
      expect(cerrs).toEqual([]);
      expect(perrs).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'activity-tablet-768.png'), fullPage: true });
      await ctx.close();
    }

    // Desktop 1280: same feed rows with identical wrapping protection,
    // desktop rail replaces the mobile selector, overflow stays 0.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const cerrs: string[] = [];
      const perrs: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
      await staffLogin(page);
      await gotoActivity(page, BMR);
      expect(await page.locator(ROWS).count(), 'desktop feed renders').toBeGreaterThanOrEqual(1);
      expect(await page.locator('main section table:visible').count(), 'still no table at desktop').toBe(0);
      expect(await docOverflow(page), 'desktop overflow').toBeLessThanOrEqual(1);
      await expect(page.getByRole('button', { name: 'BMR section' })).toBeHidden();
      const inner = await page.locator(CHANGED_ITEMS).evaluateAll((els) =>
        Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth))
      );
      expect(inner, 'desktop changed rows intact').toBeLessThanOrEqual(1);
      expect(cerrs, 'console errors').toEqual([]);
      expect(perrs, 'page errors').toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, 'activity-desktop-1280.png'), fullPage: true });
      await ctx.close();
    }
  });

  // The fix touches the shared ActivityTimeline (also rendered by customer /
  // plot / payment / land-registration pages and the global feed), not the
  // shared BMR tabs module — prove the neighboring BMR card surfaces that
  // share components/bmr/tabs.tsx still render their mobile card lists.
  test('negative control 390px — dev charges, registration charges and refunds cards intact', async ({
    browser,
  }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({ viewport: { width: 390, height: MOBILE_H }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const cerrs: string[] = [];
    const perrs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => perrs.push(String((e as Error)?.message ?? e).slice(0, 200)));
    await staffLogin(page);
    const CARD = 'main ul.lg\\:hidden';

    for (const tab of ['dev-charges', 'registration-charges'] as const) {
      await page.goto(`${BASE}/bmrs/${CONTROL_BMR}?tab=${tab}`);
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
      expect(await page.locator(`${CARD} li:visible`).count(), `${tab} cards intact`).toBeGreaterThanOrEqual(1);
      expect(await page.locator('main table:visible').count(), `${tab} table hidden`).toBe(0);
      expect(await docOverflow(page), `${tab} overflow`).toBeLessThanOrEqual(1);
    }

    await page.goto(`${BASE}/bmrs/${BMR}?tab=refunds`);
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('main h1')).toBeVisible({ timeout: 15000 });
    expect(await page.locator(`${CARD} li:visible`).count(), 'refunds cards intact').toBeGreaterThanOrEqual(1);
    expect(await page.locator('main table:visible').count(), 'refunds table hidden').toBe(0);
    expect(await docOverflow(page), 'refunds overflow').toBeLessThanOrEqual(1);

    expect(cerrs, 'console errors').toEqual([]);
    expect(perrs, 'page errors').toEqual([]);
    await ctx.close();
  });
});
