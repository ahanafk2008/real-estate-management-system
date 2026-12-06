// BMR Registration Charges mobile probe: geometry, visibility, touch targets,
// dialog containment, dropdown containment, console/page errors.
// AUDIT-ONLY: no writes, no form submissions that mutate.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { login, mobileCtx, desktopCtx, writeJson, shot, BASE, OUT, WIDTHS } from './lib.mjs';

const BMR_FILE = path.join('e:\\real-estate-management-system', 'tests', 'mobile-dev-charges-audit', '_bmr.json');

// ---------- in-page fact collector for the BMR tab ----------
function factsFn() {
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const main = document.querySelector('main');
  const out = { vw, vh, url: location.pathname + location.search };
  out.docOverflow = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);

  const table = main ? main.querySelector('table') : null;
  out.table = table ? { visible: vis(table), rect: R(table), head: T(table.querySelector('thead')).slice(0, 120), rows: table.querySelectorAll('tbody tr').length } : null;

  const cardsUl = main ? main.querySelector('ul.lg\\:hidden') : null;
  out.cards = cardsUl ? { present: true, visible: vis(cardsUl), count: cardsUl.querySelectorAll('li').length } : { present: false };

  const firstCard = cardsUl ? cardsUl.querySelector('li') : null;
  out.cardBtns = firstCard
    ? [...firstCard.querySelectorAll('button')].filter(vis).map((b) => ({ text: T(b).slice(0, 30), rect: R(b) }))
    : [];
  out.cardAllBtns = firstCard
    ? [...firstCard.querySelectorAll('button')].map((b) => ({ text: T(b).slice(0, 30), rect: R(b), visible: vis(b) }))
    : [];

  const addBtn = main ? [...main.querySelectorAll('button')].find((x) => /Add charge/i.test(x.textContent || '')) : null;
  out.addBtn = addBtn ? { text: T(addBtn).slice(0, 40), rect: R(addBtn), visible: vis(addBtn) } : null;

  out.headerText = (() => {
    const h = main ? [...main.querySelectorAll('h2, h3')].find((x) => /Registration Charges/.test(T(x) || '')) : null;
    if (!h) return null;
    return T(h.parentElement).slice(0, 220);
  })();

  out.innerOverflows = main
    ? [...main.querySelectorAll('*')].filter((el) => el.scrollWidth - el.clientWidth > 2 && getComputedStyle(el).overflowX === 'visible')
      .slice(0, 8).map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 80), sw: el.scrollWidth, cw: el.clientWidth }))
    : [];

  const sectionTrigger = [...document.querySelectorAll('button')].find((b) => /BMR section/.test(b.getAttribute('aria-label') || ''));
  out.sectionTrigger = sectionTrigger ? { rect: R(sectionTrigger), visible: vis(sectionTrigger) } : null;

  out.offscreen = main
    ? [...main.querySelectorAll('button, a')].filter(vis).map((b) => ({ text: T(b).slice(0, 30), rect: R(b) }))
        .filter((x) => x.rect.l < -1 || x.rect.r > vw + 1)
    : [];
  return out;
}

// ---------- in-page fact collector for an open dialog ----------
function dialogFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const out = { vw, vh };
  const dlg = document.querySelector('[role="dialog"]');
  out.found = !!dlg;
  if (!dlg) return out;
  const panel = dlg.querySelector('.sheet-panel') || dlg.firstElementChild;
  out.panel = panel ? R(panel) : null;
  out.inH = panel ? (() => { const r = panel.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })() : false;
  out.inV = panel ? (() => { const r = panel.getBoundingClientRect(); return r.top >= -1 && r.bottom <= vh + 1; })() : false;
  out.overflowX = panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : 0;
  out.footerBtns = panel
    ? [...panel.querySelectorAll('button')].map((b) => ({ text: T(b).slice(0, 24), rect: R(b), inView: b.getBoundingClientRect().bottom <= vh + 1 && b.getBoundingClientRect().top >= -1 }))
    : [];
  out.bodyOverflow = document.body.style.overflow;
  const listbox = document.querySelector('[role="listbox"]');
  out.listbox = listbox
    ? { rect: R(listbox), inH: (() => { const r = listbox.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })(), inV: (() => { const r = listbox.getBoundingClientRect(); return r.top >= -1 && r.bottom <= vh + 1; })() }
    : null;
  return out;
}


// ---------- run ----------
const browser = await chromium.launch();
const results = {};
const errors = [];

try {
  const cookies = await login(browser);

  // Resolve a BMR that actually has registration charges (from the global page).
  {
    const ctx = await desktopCtx(browser, cookies, 1280);
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push('global-console: ' + m.text().slice(0, 160)); });
    page.on('pageerror', (e) => errors.push('global-pageerror: ' + String(e).slice(0, 160)));
    await page.goto(BASE + '/financial/registration-charges', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(800);
    const hrefs = await page.evaluate(() =>
      [...document.querySelectorAll('main a')].map((a) => a.getAttribute('href')).filter((h) => /^\/bmrs\/[0-9a-f-]{36}$/.test(h || '')));
    const stored = JSON.parse(fs.readFileSync(BMR_FILE, 'utf8')).bmrId;
    const pick = hrefs.find((h) => h.includes(stored)) || hrefs[0] || null;
    if (!pick) throw new Error('No BMR with registration charges found on global page');
    const bmrId = pick.split('/').pop();
    fs.writeFileSync(path.join(OUT, '_bmr.json'), JSON.stringify({ bmrId, href: pick }));
    results._bmr = { bmrId, globalRows: hrefs.length };
    await ctx.close();
  }
  const bmrId = JSON.parse(fs.readFileSync(path.join(OUT, '_bmr.json'), 'utf8')).bmrId;

  // Mobile/tablet sweeps of the BMR tab.
  for (const w of WIDTHS.concat([768])) {
    const ctx = await mobileCtx(browser, cookies, w, w >= 768 ? 1024 : 844);
    const page = await ctx.newPage();
    const cerrs = [], perrs = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => perrs.push(String(e).slice(0, 160)));
    await page.goto(`${BASE}/bmrs/${bmrId}?tab=registration-charges`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(700);
    const facts = await page.evaluate(factsFn);
    facts.consoleErrors = cerrs;
    facts.pageErrors = perrs;
    results['w' + w] = facts;
    await shot(page, `tab-${w}.png`);
    await ctx.close();
  }

  // Desktop regression.
  {
    const ctx = await desktopCtx(browser, cookies, 1280);
    const page = await ctx.newPage();
    const cerrs = [], perrs = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => perrs.push(String(e).slice(0, 160)));
    await page.goto(`${BASE}/bmrs/${bmrId}?tab=registration-charges`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(700);
    const facts = await page.evaluate(factsFn);
    facts.consoleErrors = cerrs;
    facts.pageErrors = perrs;
    results.w1280 = facts;
    await shot(page, 'tab-1280.png');
    await ctx.close();
  }

  // Dialog probes at 320 and 390: Add (with charge-type listbox), Details, Edit.
  for (const w of [320, 390]) {
    const ctx = await mobileCtx(browser, cookies, w);
    const page = await ctx.newPage();
    const cerrs = [], perrs = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => perrs.push(String(e).slice(0, 160)));
    await page.goto(`${BASE}/bmrs/${bmrId}?tab=registration-charges`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(700);
    const d = {};

    // --- Add dialog ---
    const addBtn = page.locator('main button:visible').filter({ hasText: /Add charge/ }).first();
    if (await addBtn.count()) {
      await addBtn.click({ timeout: 10000 }).catch((e) => (d.addOpenErr = String(e).slice(0, 120)));
      await page.waitForTimeout(500);
      d.add = await page.evaluate(dialogFactsFn);
      const trigger = page.locator('[role="dialog"] button[aria-haspopup="listbox"]').first();
      if (await trigger.count()) {
        await trigger.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(400);
        d.addListbox = await page.evaluate(dialogFactsFn);
        await shot(page, `add-listbox-${w}.png`);
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(250);
        d.listboxClosedByEsc = await page.evaluate(() => !document.querySelector('[role="listbox"]'));
      } else {
        d.addNoListboxTrigger = true;
      }
      await shot(page, `add-${w}.png`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      d.addClosedByEsc = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
      // reopen, close by outside click
      await addBtn.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(400);
      await page.mouse.click(6, 6);
      await page.waitForTimeout(400);
      d.addClosedByOutside = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
    } else {
      d.addMissing = true;
    }

    // --- Details dialog (card title tap) ---
    const cardTitle = page.locator('main ul.lg\\:hidden li button:visible').first();
    if (await cardTitle.count()) {
      await cardTitle.click({ timeout: 10000 }).catch((e) => (d.detailsOpenErr = String(e).slice(0, 120)));
      await page.waitForTimeout(1200);
      d.details = await page.evaluate(dialogFactsFn);
      await shot(page, `details-${w}.png`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      d.detailsClosedByEsc = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
    } else {
      d.detailsMissing = true;
    }

    // --- Edit dialog (card Edit action) ---
    const editBtn = page.locator('main button:visible').filter({ hasText: /^Edit$/ }).first();
    if (await editBtn.count()) {
      d.editBtn = await editBtn.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; });
      await editBtn.click({ timeout: 10000 }).catch((e) => (d.editOpenErr = String(e).slice(0, 120)));
      await page.waitForTimeout(600);
      d.edit = await page.evaluate(dialogFactsFn);
      const trigger = page.locator('[role="dialog"] button[aria-haspopup="listbox"]').first();
      if (await trigger.count()) {
        await trigger.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(400);
        d.editListbox = await page.evaluate(dialogFactsFn);
        await shot(page, `edit-listbox-${w}.png`);
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(250);
      }
      await shot(page, `edit-${w}.png`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      d.editClosedByEsc = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
    } else {
      d.editMissing = true;
    }

    // --- Section dropdown ---
    const st = page.getByRole('button', { name: 'BMR section' });
    if (await st.count()) {
      await st.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(400);
      d.section = await page.evaluate(() => {
        const lb = document.querySelector('[role="listbox"]');
        if (!lb) return null;
        const r = lb.getBoundingClientRect();
        return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width), inH: r.left >= -1 && r.right <= innerWidth + 1 };
      });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }

    d.consoleErrors = cerrs;
    d.pageErrors = perrs;
    results['dialog' + w] = d;
    await ctx.close();
  }

  writeJson('probe-results.json', results);
  writeJson('probe-errors.json', errors);
  console.log(JSON.stringify(results, null, 1));
  console.log('ERRORS:', JSON.stringify(errors));
} finally {
  await browser.close();
}
