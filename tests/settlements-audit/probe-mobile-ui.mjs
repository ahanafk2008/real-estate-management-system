// AUDIT-ONLY live probe: Settlements mobile UI (list / create / detail).
// Read-only navigation + opening/closing dialogs and dropdowns only. The
// "Confirm settlement" button is NEVER clicked (no financial mutation), and
// the create form never submits.
import { chromium } from '@playwright/test';
import { BASE, SHOTS, mobileCtx, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440, 768, 1280];
const SHOT_WIDTHS = new Set([320, 390, 440, 768, 1280]);
const LONG_TOKEN = 'X'.repeat(64);

/** Geometry + representation + touch-target audit of the current page. */
async function audit(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const de = document.documentElement;
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
    };
    // Elements whose right edge escapes the viewport. A scrollable ancestor
    // (overflow-x auto/scroll) makes them reachable; overflow hidden with no
    // scroll ancestor = inaccessible.
    const escaped = [];
    const scrollables = [];
    for (const el of document.querySelectorAll('main *, [role="dialog"] *, [role="listbox"] *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const s = getComputedStyle(el);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') {
        if (el.scrollWidth - el.clientWidth > 1) {
          scrollables.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 60), over: el.scrollWidth - el.clientWidth });
        }
      }
      if (r.right <= vw + 1 && r.left >= -1) continue;
      let a = el.parentElement;
      let reachable = false;
      let clippedHidden = false;
      while (a) {
        const as = getComputedStyle(a);
        if (as.overflowX === 'auto' || as.overflowX === 'scroll') { reachable = true; break; }
        if (as.overflowX === 'hidden') clippedHidden = true;
        if (a === de || a === document.body) break;
        a = a.parentElement;
      }
      if (!reachable && !clippedHidden && (de.scrollWidth - de.clientWidth > 1)) reachable = true;
      if (!reachable) {
        escaped.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 70), text: (el.textContent || '').trim().slice(0, 50), rightOver: Math.round(r.right - vw) });
      }
    }
    const box = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; };
    const cardsUl = document.querySelector('main ul.lg\\:hidden');
    const anyTableVisible = [...document.querySelectorAll('main table')].some(vis);
    const cardItems = cardsUl ? [...cardsUl.children].filter(vis).length : 0;
    const detailsLinks = [...document.querySelectorAll('main a')].filter(a =>
      /\/financial\/settlements\/[0-9a-f-]{20,}/.test(a.getAttribute('href') || '') && vis(a));
    const titleLinks = cardsUl ? [...cardsUl.querySelectorAll('li a')].filter(a => /BMR \d+/.test(a.textContent || '') && vis(a)) : [];
    const newBtn = [...document.querySelectorAll('main a, main button')].find(el => /New Settlement/.test(el.textContent || '') && vis(el));
    const statusTrig = document.querySelector('main button[aria-label="Settlement status"]');
    const viewBmr = [...document.querySelectorAll('main a')].find(a => a.textContent.trim() === 'View BMR' && vis(a));
    const pdfBtn = [...document.querySelectorAll('main button, main a')].find(b => /PDF/i.test(b.textContent || '') && vis(b));
    return {
      vw, vh: window.innerHeight,
      docOverflow: Math.max(0, de.scrollWidth - de.clientWidth),
      escapedCount: escaped.length,
      escaped: escaped.slice(0, 10),
      scrollables: scrollables.slice(0, 8),
      cards: { present: !!cardsUl, visible: !!cardsUl && vis(cardsUl), items: cardItems },
      tableVisible: anyTableVisible,
      h1: document.querySelector('main h1')?.textContent?.trim() ?? null,
      subtitle: document.querySelector('main h1')?.parentElement?.textContent?.replace(/\s+/g, ' ').slice(0, 110) ?? null,
      touch: {
        details: detailsLinks.slice(0, 2).map(box),
        cardTitle: titleLinks.slice(0, 2).map(box),
        newSettlement: newBtn ? box(newBtn) : null,
        statusTrigger: statusTrig ? box(statusTrig) : null,
        viewBmr: viewBmr ? box(viewBmr) : null,
        pdf: pdfBtn ? box(pdfBtn) : null,
      },
      rowText: cardsUl ? [...cardsUl.querySelectorAll('li')].slice(0, 2).map(li => li.innerText.replace(/\s+/g, ' ').slice(0, 140)) : [],
      tableHeaders: anyTableVisible ? [...document.querySelectorAll('main table thead th')].map(th => th.textContent.trim()) : [],
    };
  });
}

function log(tag, a) {
  console.log(`[${tag}] docOverflow=${a.docOverflow} escaped=${a.escapedCount} cards(items=${a.cards.items},vis=${a.cards.visible}) tableVis=${a.tableVisible}`);
  console.log(`   touch: details=${JSON.stringify(a.touch.details)} title=${JSON.stringify(a.touch.cardTitle)} new=${JSON.stringify(a.touch.newSettlement)} status=${JSON.stringify(a.touch.statusTrigger)} viewBmr=${JSON.stringify(a.touch.viewBmr)} pdf=${JSON.stringify(a.touch.pdf)}`);
  for (const e of a.escaped.slice(0, 4)) console.log(`   ESCAPED <${e.tag}> rightOver=${e.rightOver} "${e.text}" cls=${e.cls}`);
  for (const s of a.scrollables.slice(0, 4)) console.log(`   scrollable <${s.tag}> inner=${s.over}px cls=${s.cls}`);
}

async function newErrorProbe(page) {
  const errs = { console: [], page: [] };
  page.on('console', (m) => { if (m.type() === 'error') errs.console.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errs.page.push(String(e?.message ?? e).slice(0, 200)));
  return errs;
}

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  {
    const c = await desktopCtx(browser, cookies, 1280, 800);
    const p = await c.newPage();
    await p.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    if (/Sign in/i.test(await p.evaluate(() => document.body.innerText.slice(0, 300)))) {
      await c.close();
      cookies = await login(browser);
    } else {
      await c.close();
    }
  }

  const out = {};

  // ---------- A. LIST at every required width ----------
  out.list = [];
  for (const w of WIDTHS) {
    const h = w <= 440 ? 844 : w <= 768 ? 1024 : 800;
    const c = w === 1280 ? await desktopCtx(browser, cookies, w, h) : await mobileCtx(browser, cookies, w, h);
    const p = await c.newPage();
    const errs = await newErrorProbe(p);
    const entry = { w, h };

    await p.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    entry.active = await audit(p);
    log(`${w} active`, entry.active);
    if (SHOT_WIDTHS.has(w)) await shot(p, `probe-list-active-${w}.png`, true);

    // Status dropdown: open -> containment -> Escape -> outside click -> select cancelled
    const trig = p.locator('main button[aria-label="Settlement status"]');
    await trig.click();
    await p.waitForTimeout(350);
    entry.dropdown = await p.evaluate(() => {
      const lb = document.querySelector('[role="listbox"]');
      if (!lb) return { open: false };
      const r = lb.getBoundingClientRect();
      return {
        open: true,
        box: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        inside: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
        options: [...lb.querySelectorAll('[role="option"]')].map(o => ({ t: o.textContent.trim(), h: Math.round(o.getBoundingClientRect().height) })),
        expanded: document.querySelector('main button[aria-label="Settlement status"]').getAttribute('aria-expanded'),
      };
    });
    if (w === 390) await shot(p, 'probe-status-dropdown-390.png');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(250);
    entry.dropdown.escClosed = !(await p.evaluate(() => !!document.querySelector('[role="listbox"]')));
    await trig.click();
    await p.waitForTimeout(300);
    await p.mouse.click(Math.min(15, w - 5), 60);
    await p.waitForTimeout(300);
    entry.dropdown.outsideClosed = !(await p.evaluate(() => !!document.querySelector('[role="listbox"]')));
    await trig.click();
    await p.waitForTimeout(300);
    if (await p.evaluate(() => !!document.querySelector('[role="listbox"]'))) {
      await p.locator('[role="listbox"] [role="option"]', { hasText: 'Cancelled settlements' }).click();
      await p.waitForURL(/status=cancelled/, { timeout: 15000 });
      await p.waitForTimeout(1100);
    } else {
      entry.dropdown.selectFailed = true;
    }
    entry.cancelled = await audit(p);
    log(`${w} cancelled`, entry.cancelled);
    if (SHOT_WIDTHS.has(w)) await shot(p, `probe-list-cancelled-${w}.png`, true);

    // Long-token search reflection (empty state wrapping)
    await p.goto(`${BASE}/financial/settlements?status=active&q=${LONG_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    entry.longQuery = await audit(p);
    entry.longQuery.emptyText = await p.evaluate(() =>
      [...document.querySelectorAll('main p, main h2, main h3')].map(e => e.textContent).filter(t => /No .*settlements found/.test(t))[0]?.slice(0, 140) ?? null);
    if (w === 320) await shot(p, 'probe-long-query-320.png', true);

    entry.errors = errs;
    out.list.push(entry);
    await c.close();
  }


  // ---------- B. DETAIL pages (active + cancelled settlement) ----------
  {
    const c = await desktopCtx(browser, cookies, 1280, 800);
    const p = await c.newPage();
    await p.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    out.ids = await p.evaluate(() => ({
      active: Array.from(document.querySelectorAll('main table a[href*="/financial/settlements/"]'))
        .map(a => a.getAttribute('href')).slice(0, 3),
      activeRows: Array.from(document.querySelectorAll('main table tbody tr')).map(tr => tr.innerText.replace(/\s+/g, ' ').slice(0, 90)).slice(0, 5),
    }));
    await p.goto(`${BASE}/financial/settlements?status=cancelled`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    out.ids.cancelled = await p.evaluate(() =>
      Array.from(document.querySelectorAll('main table a[href*="/financial/settlements/"]'))
        .map(a => a.getAttribute('href')).slice(0, 2));
    await c.close();
  }
  out.detail = [];
  const detailTargets = [
    ...(out.ids.active || []).slice(0, 1).map(u => ({ kind: 'active', url: u })),
    ...(out.ids.cancelled || []).slice(0, 1).map(u => ({ kind: 'cancelled', url: u })),
  ];
  for (const t of detailTargets) {
    for (const w of WIDTHS) {
      const h = w <= 440 ? 844 : w <= 768 ? 1024 : 800;
      const c = w === 1280 ? await desktopCtx(browser, cookies, w, h) : await mobileCtx(browser, cookies, w, h);
      const p = await c.newPage();
      const errs = await newErrorProbe(p);
      const resp = await p.goto(BASE + t.url, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(1400);
      const a = await audit(p);
      const extra = await p.evaluate(() => {
        const dds = Array.from(document.querySelectorAll('main dl dd'));
        const vw = innerWidth;
        const ddEsc = dds.filter(dd => dd.getBoundingClientRect().right > vw + 1)
          .map(dd => ({ t: dd.textContent.trim().slice(0, 40), right: Math.round(dd.getBoundingClientRect().right) }));
        return {
          ddEscapes: ddEsc,
          wrappers: Array.from(document.querySelectorAll('main .overflow-x-auto')).map(el => ({
            client: el.clientWidth, scroll: el.scrollWidth, scrollable: el.scrollWidth > el.clientWidth,
            ovx: getComputedStyle(el).overflowX,
          })),
          refundTablePresent: Array.from(document.querySelectorAll('main table')).some(t => /Approved by/.test(t.textContent)),
          allocRows: document.querySelectorAll('main table tbody tr').length,
          longTexts: dds.map(dd => dd.textContent.trim()).filter(t => t.length > 40).slice(0, 3),
        };
      });
      const entry = { ...t, w, status: resp ? resp.status() : null, ...a, ...extra };
      log(`detail ${t.kind} ${w}`, entry);
      if (SHOT_WIDTHS.has(w)) await shot(p, `probe-detail-${t.kind}-${w}.png`, true);
      entry.errors = errs;
      out.detail.push(entry);
      await c.close();
    }
  }


  // ---------- C. CREATE flow at 320 / 390 / 440 / 1280 ----------
  out.create = [];
  for (const w of [320, 390, 440, 1280]) {
    const h = w <= 440 ? 844 : 800;
    const c = w === 1280 ? await desktopCtx(browser, cookies, w, h) : await mobileCtx(browser, cookies, w, h);
    const p = await c.newPage();
    const errs = await newErrorProbe(p);
    const flow = { w, errors: [] };
    try {
      await p.goto(`${BASE}/financial/settlements/new`, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(1300);
      flow.picker = await audit(p);
      log(`create ${w} picker`, flow.picker);

      await p.getByPlaceholder(/BMR number or customer name/).fill('218');
      await p.getByRole('button', { name: 'Find' }).click();
      await p.waitForTimeout(2600);
      flow.results = await p.evaluate(() =>
        Array.from(document.querySelectorAll('main ul > li button')).map(b => ({
          t: b.innerText.replace(/\s+/g, ' ').slice(0, 80),
          h: Math.round(b.getBoundingClientRect().height),
          w: Math.round(b.getBoundingClientRect().width),
        })));
      if (flow.results.length > 0) {
        await p.locator('main ul > li button').first().click();
        await p.waitForURL(/bmr=/, { timeout: 30000 });
        await p.waitForTimeout(2400);
      }
      flow.form = await audit(p);
      log(`create ${w} form`, flow.form);
      if (SHOT_WIDTHS.has(w)) await shot(p, `probe-create-form-${w}.png`, true);

      // Method dropdown (MeridianSelect: button[aria-label="Settlement method"])
      const mtrig = p.locator('main button[aria-label="Settlement method"]');
      await mtrig.scrollIntoViewIfNeeded();
      await mtrig.click();
      await p.waitForTimeout(350);
      flow.methodDd = await p.evaluate(() => {
        const lb = document.querySelector('[role="listbox"]');
        if (!lb) return { open: false };
        const r = lb.getBoundingClientRect();
        return {
          open: true,
          inside: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
          box: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          options: [...lb.querySelectorAll('[role="option"]')].map(o => ({ t: o.textContent.trim(), h: Math.round(o.getBoundingClientRect().height) })),
        };
      });
      if (SHOT_WIDTHS.has(w)) await shot(p, `probe-method-dropdown-${w}.png`);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(250);
      flow.methodDd.escClosed = !(await p.evaluate(() => !!document.querySelector('[role="listbox"]')));
      await mtrig.click();
      await p.waitForTimeout(300);
      await p.mouse.click(5, 40);
      await p.waitForTimeout(300);
      flow.methodDd.outsideClosed = !(await p.evaluate(() => !!document.querySelector('[role="listbox"]')));
      await mtrig.click();
      await p.waitForTimeout(300);
      await p.locator('[role="listbox"] [role="option"]', { hasText: 'Bank' }).click();
      await p.waitForTimeout(300);
      flow.methodAfterSelect = await p.evaluate(() => ({
        lbClosed: !document.querySelector('[role="listbox"]'),
        triggerText: document.querySelector('main button[aria-label="Settlement method"]')?.textContent?.trim(),
      }));

      // Validation: clearing the date disables Review (no submit)
      const dateInput = p.locator('main input[type="date"]');
      await dateInput.scrollIntoViewIfNeeded();
      await dateInput.fill('');
      await p.waitForTimeout(250);
      flow.validation = {
        reviewDisabledWhenNoDate: await p.locator('main button', { hasText: 'Review settlement' }).first().isDisabled(),
      };
      await dateInput.fill('2026-10-01');
      await p.waitForTimeout(250);
      flow.validation.reviewEnabledWithDate = await p.locator('main button', { hasText: 'Review settlement' }).first().isEnabled();


      // Review -> ConfirmDialog (NEVER confirm)
      const review = p.locator('main button', { hasText: 'Review settlement' }).first();
      await review.scrollIntoViewIfNeeded();
      await review.click();
      await p.waitForTimeout(600);
      flow.dialog = await p.evaluate(() => {
        const panel = document.querySelector('[role="dialog"] .sheet-panel');
        if (!panel) return { open: false };
        const r = panel.getBoundingClientRect();
        const btns = Array.from(panel.querySelectorAll('button')).map(b => {
          const br = b.getBoundingClientRect();
          return { t: b.textContent.trim(), h: Math.round(br.height), inVP: br.top >= -1 && br.bottom <= innerHeight + 1 && br.left >= -1 && br.right <= innerWidth + 1 };
        });
        return {
          open: true,
          inside: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
          box: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          panelHOverflow: Math.max(0, panel.scrollWidth - panel.clientWidth),
          bodyScrollable: (() => { const b = panel.querySelector('.overflow-y-auto'); return b ? b.scrollHeight > b.clientHeight : null; })(),
          buttons: btns,
          hasConfirm: btns.some(b => /Confirm settlement/.test(b.t)),
          lock: document.body.style.overflow,
        };
      });
      if (SHOT_WIDTHS.has(w)) await shot(p, `probe-confirm-dialog-${w}.png`);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(400);
      flow.dialog.escClosed = !(await p.evaluate(() => !!document.querySelector('[role="dialog"] .sheet-panel')));
      flow.dialog.lockReleased = (await p.evaluate(() => document.body.style.overflow)) !== 'hidden';
      // Reopen -> Cancel closes
      await review.scrollIntoViewIfNeeded();
      await review.click();
      await p.waitForTimeout(500);
      await p.locator('[role="dialog"] .sheet-panel button', { hasText: 'Cancel' }).first().click();
      await p.waitForTimeout(400);
      flow.dialog.cancelClosed = !(await p.evaluate(() => !!document.querySelector('[role="dialog"] .sheet-panel')));
      // Reopen -> outside click (overlay) closes where supported
      await review.scrollIntoViewIfNeeded();
      await review.click();
      await p.waitForTimeout(500);
      const overlay = await p.evaluate(() => {
        const ov = document.querySelector('.sheet-overlay') || document.querySelector('[role="dialog"]');
        if (!ov) return null;
        const r = ov.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      if (overlay) {
        await p.mouse.click(overlay.x + overlay.w / 2, Math.max(2, overlay.y + 3));
        await p.waitForTimeout(450);
        flow.dialog.overlayClickClosed = !(await p.evaluate(() => !!document.querySelector('[role="dialog"] .sheet-panel')));
      }
      if (await p.evaluate(() => !!document.querySelector('[role="dialog"] .sheet-panel'))) {
        await p.keyboard.press('Escape');
        await p.waitForTimeout(300);
      }
      flow.errors = errs;
    } catch (e) {
      flow.errors = errs;
      flow.fatal = String(e.message).slice(0, 300);
    }
    out.create.push(flow);
    await c.close();
  }


  // ---------- D. STAFF permission probe at 390 ----------
  {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US' });
    const p = await c.newPage();
    const errs = await newErrorProbe(p);
    const staff = { w: 390 };
    try {
      await p.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
      await p.fill('input[name="email"]', 'staff@rems-dev.test');
      await p.fill('input[name="password"]', 'password123');
      await p.click('button[type="submit"]');
      await p.waitForURL(/\/dashboard/, { timeout: 60000 });
      await p.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(1300);
      staff.list = await audit(p);
      staff.seesNewSettlement = staff.list.touch.newSettlement !== null;
      log('staff list 390', staff.list);
      await shot(p, 'probe-staff-list-390.png', true);
      if (out.ids.active?.[0]) {
        await p.goto(BASE + out.ids.active[0], { waitUntil: 'domcontentloaded' });
        await p.waitForTimeout(1400);
        staff.detail = await audit(p);
        staff.detailHasAdminHistory = await p.evaluate(() => /events for this settlement/.test(document.body.innerText));
        log('staff detail 390', staff.detail);
        await shot(p, 'probe-staff-detail-390.png', true);
      }
      await p.goto(`${BASE}/financial/settlements/new`, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(1300);
      staff.create = await audit(p);
      log('staff create 390', staff.create);
    } catch (e) {
      staff.fatal = String(e.message).slice(0, 300);
    }
    staff.errors = errs;
    out.staff = staff;
    await c.close();
  }

  writeJson('probe-mobile-ui.json', out);
  console.log('\nprobe-mobile-ui complete -> probe-mobile-ui.json');
  await browser.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });

