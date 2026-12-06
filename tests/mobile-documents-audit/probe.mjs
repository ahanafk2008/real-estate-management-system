// BMR Documents mobile probe — AUDIT ONLY, no writes.
// Measures list layout, touch targets, Add dialog, dropdown, file input.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright';

const ROOT = 'e:\\real-estate-management-system';
const OUT = path.join(ROOT, 'tests', 'mobile-documents-audit');
const BASE = 'http://localhost:3000';
fs.mkdirSync(OUT, { recursive: true });

function base32Decode(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function totp(secret) {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const o = h[h.length - 1] & 0x0f;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1e6).toString().padStart(6, '0');
}
async function staffCookies(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
  const cookies = await ctx.cookies();
  await ctx.close();
  return cookies;
}
async function adminCookies(browser) {
  const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('input[name="email"]', 'admin@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
  await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
  const cookies = await ctx.cookies();
  await ctx.close();
  return cookies;
}
async function mobileCtx(browser, cookies, w, h = 844) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, locale: 'en-US' });
  await ctx.addCookies(cookies);
  return ctx;
}

function tabFactsFn() {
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
  out.mainText = main ? T(main).slice(0, 600) : null;
  // documents grid/cards
  const grid = main ? main.querySelector('.grid.grid-cols-1') : null;
  out.grid = grid ? { rect: R(grid), visible: vis(grid), cls: String(grid.className).slice(0,120) } : null;
  const cards = main ? [...main.querySelectorAll('.grid > div')] : [];
  out.cardCount = cards.length;
  out.cards = cards.slice(0,4).map((c) => ({ rect: R(c), visible: vis(c), text: T(c).slice(0,160) }));
  // tables (should be none on documents tab)
  const tables = main ? [...main.querySelectorAll('table')] : [];
  out.tables = tables.map((t) => ({ visible: vis(t), rect: R(t) }));
  // Add document button
  const add = main ? [...main.querySelectorAll('button')].find((x) => /Add document/i.test(x.textContent || '')) : null;
  out.addBtn = add ? { text: T(add).slice(0,40), rect: R(add), visible: vis(add) } : null;
  // Download links + remove buttons
  const dls = main ? [...main.querySelectorAll('a')].filter((a) => /Download/i.test(a.textContent || '')) : [];
  out.downloads = dls.slice(0,3).map((a) => ({ text: T(a).slice(0,30), rect: R(a), visible: vis(a) }));
  const rems = main ? [...main.querySelectorAll('button')].filter((b) => /Remove/i.test(b.textContent || '')) : [];
  out.removes = rems.slice(0,3).map((b) => ({ text: T(b).slice(0,30), rect: R(b), visible: vis(b) }));
  // empty state
  out.emptyState = main ? /No documents uploaded/i.test(main.textContent || '') : false;
  // offscreen visible actions
  out.offscreen = main ? [...main.querySelectorAll('button, a')].filter(vis).map((b) => ({ text: T(b).slice(0,30), rect: R(b) })).filter((x) => x.rect.l < -1 || x.rect.r > vw + 1) : [];
  // inner visible-overflow (non-scroll containers that overflow)
  out.innerOverflows = main ? [...main.querySelectorAll('*')].filter((el) => el.scrollWidth - el.clientWidth > 2 && getComputedStyle(el).overflowX === 'visible').slice(0,8).map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0,80), sw: el.scrollWidth, cw: el.clientWidth })) : [];
  // widest element vs viewport
  out.widest = main ? Math.max(0, ...[...main.querySelectorAll('*')].map((el) => el.getBoundingClientRect().width - vw)) : 0;
  return out;
}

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
  // fields
  out.fields = panel ? [...panel.querySelectorAll('button, input, [role="alert"], p')].slice(0,20).map((el) => ({ tag: el.tagName, type: el.getAttribute('type'), text: T(el).slice(0,60), rect: R(el) })) : [];
  const fileInput = panel ? panel.querySelector('input[type="file"]') : null;
  out.fileInput = fileInput ? R(fileInput) : null;
  out.fileInputInH = fileInput ? (() => { const r = fileInput.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })() : false;
  out.footerBtns = panel ? [...panel.querySelectorAll('button')].filter((b) => /Cancel|Upload|Close/i.test(b.textContent || '')).map((b) => ({ text: T(b).slice(0,24), rect: R(b), inView: b.getBoundingClientRect().bottom <= vh + 1 && b.getBoundingClientRect().top >= -1 })) : [];
  // scrollable body?
  const body = panel ? panel.querySelector('.overflow-y-auto') : null;
  out.bodyScrollable = body ? { scrollH: body.scrollHeight, clientH: body.clientHeight, canScroll: body.scrollHeight > body.clientHeight + 1 } : null;
  const listbox = document.querySelector('[role="listbox"]');
  out.listbox = listbox ? { rect: R(listbox), inH: (() => { const r = listbox.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })(), inV: (() => { const r = listbox.getBoundingClientRect(); return r.top >= -1 && r.bottom <= vh + 1; })() } : null;
  out.docOverflow = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
  return out;
}

const browser = await chromium.launch();
const results = {};
try {
  const staff = await staffCookies(browser);
  const admin = await adminCookies(browser);

  // 1) find BMRs with and without documents (admin sees all)
  const knownIds = [];
  try {
    for (const f of ['tests/mobile-dev-charges-audit/_bmr.json','tests/mobile-refunds-audit/_bmr.json','tests/mobile-refunds-audit/_entry-bmr.json','tests/mobile-reg-charges-audit/_bmr.json']) {
      const j = JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
      if (j.bmrId && !knownIds.includes(j.bmrId)) knownIds.push(j.bmrId);
    }
  } catch {}
  // collect BMR hrefs from /bmrs list as admin
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addCookies(admin);
    const page = await ctx.newPage();
    await page.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 }).catch(()=>{});
    await page.waitForTimeout(800);
    const hrefs = await page.evaluate(() => [...document.querySelectorAll('main a')].map((a) => a.getAttribute('href')).filter((h) => /^\/bmrs\/[0-9a-f-]{36}$/.test(h || '')));
    results.bmrListCount = hrefs.length;
    results.bmrListSample = hrefs.slice(0,10);
    for (const h of hrefs) { const id = h.split('/').pop(); if (!knownIds.includes(id)) knownIds.push(id); }
    await ctx.close();
  }
  results.knownIds = knownIds;
  // probe each candidate tab=documents for doc counts (admin ctx)
  const docCounts = [];
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addCookies(admin);
    const page = await ctx.newPage();
    for (const id of knownIds.slice(0, 20)) {
      await page.goto(`${BASE}/bmrs/${id}?tab=documents`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main h1', { timeout: 20000 }).catch(()=>{});
      await page.waitForTimeout(500);
      const c = await page.evaluate(() => {
        const main = document.querySelector('main');
        if (!main) return { n: -1, empty: false, text: '' };
        const cards = main.querySelectorAll('.grid > div');
        return { n: cards.length, empty: /No documents uploaded/i.test(main.textContent || ''), text: (main.textContent || '').replace(/\s+/g,' ').trim().slice(0,200) };
      });
      docCounts.push({ id, ...c });
      if (docCounts.filter((x) => x.n > 0).length >= 2 && docCounts.filter((x) => x.empty).length >= 1) break;
    }
    await ctx.close();
  }
  results.docCounts = docCounts;
  const withDocs = docCounts.find((x) => x.n > 0);
  const emptyBmr = docCounts.find((x) => x.empty);
  results.pickWithDocs = withDocs || null;
  results.pickEmpty = emptyBmr || null;
  fs.writeFileSync(path.join(OUT, 'probe-doc-counts.json'), JSON.stringify(results, null, 1));

  const targetWith = withDocs ? withDocs.id : knownIds[0];
  const targetEmpty = emptyBmr ? emptyBmr.id : knownIds[0];
  console.log('TARGET_WITH=' + targetWith + ' N=' + (withDocs ? withDocs.n : '?'));
  console.log('TARGET_EMPTY=' + targetEmpty);

  // 2) mobile sweeps on documents tab (staff view: layout, empty state, no Add)
  for (const w of [320, 360, 375, 390, 393, 402, 428, 430, 440, 768]) {
    const ctx = await mobileCtx(browser, staff, w, w >= 768 ? 1024 : 844);
    const page = await ctx.newPage();
    const cerrs = [], perrs = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0,160)); });
    page.on('pageerror', (e) => perrs.push(String(e).slice(0,160)));
    await page.goto(`${BASE}/bmrs/${targetWith}?tab=documents`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(700);
    const facts = await page.evaluate(tabFactsFn);
    facts.consoleErrors = cerrs; facts.pageErrors = perrs;
    results['staff-w' + w] = facts;
    await page.screenshot({ path: path.join(OUT, `staff-tab-${w}.png`), fullPage: true }).catch(()=>{});
    await ctx.close();
  }
  // 3) desktop staff
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addCookies(staff);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/bmrs/${targetWith}?tab=documents`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(700);
    results['staff-w1280'] = await page.evaluate(tabFactsFn);
    await page.screenshot({ path: path.join(OUT, 'staff-tab-1280.png'), fullPage: true }).catch(()=>{});
    await ctx.close();
  }

  // 4) admin Add-dialog probes at 320 and 390 (+ empty BMR)
  for (const w of [320, 390]) {
    const ctx = await mobileCtx(browser, admin, w);
    const page = await ctx.newPage();
    const cerrs = [], perrs = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0,200)); });
    page.on('pageerror', (e) => perrs.push(String(e).slice(0,200)));
    await page.goto(`${BASE}/bmrs/${targetEmpty}?tab=documents`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(700);
    const d = {};
    d.tabFacts = await page.evaluate(tabFactsFn);
    const addBtn = page.locator('main button:visible').filter({ hasText: /Add document/ }).first();
    d.addBtnCount = await addBtn.count();
    if (await addBtn.count()) {
      d.addBtnBox = await addBtn.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; });
      await addBtn.click({ timeout: 10000 }).catch((e) => (d.addOpenErr = String(e).slice(0,120)));
      await page.waitForTimeout(500);
      d.add = await page.evaluate(dialogFactsFn);
      await page.screenshot({ path: path.join(OUT, `add-${w}.png`) }).catch(()=>{});
      // validation: click Upload with empty form
      const uploadBtn = page.locator('[role="dialog"] button').filter({ hasText: /^Upload/ }).first();
      if (await uploadBtn.count()) {
        await uploadBtn.click({ timeout: 5000 }).catch(()=>{});
        await page.waitForTimeout(400);
        d.afterEmptySubmit = await page.evaluate(dialogFactsFn);
        await page.screenshot({ path: path.join(OUT, `add-validation-${w}.png`) }).catch(()=>{});
      }
      // dropdown open
      const trigger = page.locator('[role="dialog"] button[aria-label="Document type"]').first();
      d.triggerCount = await trigger.count();
      if (await trigger.count()) {
        d.triggerBox = await trigger.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), l: Math.round(r.left), r: Math.round(r.right) }; });
        await trigger.click({ timeout: 5000 }).catch(()=>{});
        await page.waitForTimeout(400);
        d.listboxOpen = await page.evaluate(dialogFactsFn);
        await page.screenshot({ path: path.join(OUT, `add-listbox-${w}.png`) }).catch(()=>{});
        // select an option
        const opt = page.getByRole('option', { name: 'Booking form' });
        if (await opt.count()) {
          await opt.click({ timeout: 5000 }).catch(()=>{});
          await page.waitForTimeout(300);
          d.afterSelect = await page.evaluate(() => {
            const t = document.querySelector('[role="dialog"] button[aria-label="Document type"]');
            return t ? t.textContent.replace(/\s+/g,' ').trim().slice(0,60) : null;
          });
        } else {
          // Escape closes listbox
          await page.keyboard.press('Escape').catch(()=>{});
          await page.waitForTimeout(250);
          d.listboxClosedByEsc = await page.evaluate(() => !document.querySelector('[role="listbox"]'));
          d.dialogStillOpen = await page.evaluate(() => !!document.querySelector('[role="dialog"]'));
        }
        // reopen listbox to test Escape properly if dialog still open
        const trig2 = page.locator('[role="dialog"] button[aria-label="Document type"]').first();
        if (await trig2.count() && await page.evaluate(() => !!document.querySelector('[role="dialog"]') && !document.querySelector('[role="listbox"]'))) {
          await trig2.click({ timeout: 5000 }).catch(()=>{});
          await page.waitForTimeout(350);
          d.listboxReopen = await page.evaluate(dialogFactsFn);
          await page.keyboard.press('Escape').catch(()=>{});
          await page.waitForTimeout(300);
          d.listboxClosedByEsc2 = await page.evaluate(() => !document.querySelector('[role="listbox"]'));
          d.dialogStillOpen2 = await page.evaluate(() => !!document.querySelector('[role="dialog"]'));
          // outside click on listbox
          await trig2.click({ timeout: 5000 }).catch(()=>{});
          await page.waitForTimeout(350);
          await page.mouse.click(5, 5).catch(()=>{});
          await page.waitForTimeout(300);
          d.listboxClosedByOutside = await page.evaluate(() => !document.querySelector('[role="listbox"]'));
          d.dialogStillOpen3 = await page.evaluate(() => !!document.querySelector('[role="dialog"]'));
        }
      }
      // long filename: attach a temp file with very long name via setInputFiles
      try {
        const longName = 'a'.repeat(120) + '-audit-probe-long-filename-document.pdf';
        const tmpPath = path.join(OUT, longName);
        fs.writeFileSync(tmpPath, '%PDF-1.4 probe');
        const fileInput = page.locator('[role="dialog"] input[type="file"]');
        if (await fileInput.count()) {
          await fileInput.setInputFiles(tmpPath, { timeout: 5000 }).catch((e) => (d.setFileErr = String(e).slice(0,160)));
          await page.waitForTimeout(400);
          d.afterLongFile = await page.evaluate(dialogFactsFn);
          // measure file input row overflow specifically
          d.longFileExtra = await page.evaluate(() => {
            const dlg = document.querySelector('[role="dialog"]');
            if (!dlg) return null;
            const panel = dlg.querySelector('.sheet-panel');
            const over = Math.max(0, (panel ? panel.scrollWidth - panel.clientWidth : 0));
            const docOver = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
            const input = dlg.querySelector('input[type="file"]');
            const r = input ? input.getBoundingClientRect() : null;
            return { panelOver: over, docOver, inputRect: r ? { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width) } : null, vw: innerWidth };
          });
          await page.screenshot({ path: path.join(OUT, `add-longfile-${w}.png`) }).catch(()=>{});
        }
        fs.rmSync(tmpPath, { force: true });
      } catch (e) { d.longFileErr = String(e).slice(0,200); }
      // footer reachability: scroll body to bottom, check Upload visible
      d.footerCheck = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const panel = dlg ? dlg.querySelector('.sheet-panel') : null;
        const body = panel ? panel.querySelector('.overflow-y-auto') : null;
        if (body) body.scrollTop = body.scrollHeight;
        const btn = dlg ? [...dlg.querySelectorAll('button')].find((b) => /Upload/.test(b.textContent || '')) : null;
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        return { rect: { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) }, inView: r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1 };
      });
      // Cancel closes
      const cancel = page.locator('[role="dialog"] button').filter({ hasText: /^Cancel/ }).first();
      if (await cancel.count()) {
        await cancel.click({ timeout: 5000 }).catch(()=>{});
        await page.waitForTimeout(400);
        d.closedByCancel = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
      }
      // reopen → Escape closes
      if (await addBtn.count()) {
        await addBtn.click({ timeout: 5000 }).catch(()=>{});
        await page.waitForTimeout(400);
        d.reopened = await page.evaluate(() => !!document.querySelector('[role="dialog"]'));
        await page.keyboard.press('Escape').catch(()=>{});
        await page.waitForTimeout(400);
        d.closedByEsc = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
        // reopen → outside click closes
        await addBtn.click({ timeout: 5000 }).catch(()=>{});
        await page.waitForTimeout(400);
        await page.mouse.click(6, 6).catch(()=>{});
        await page.waitForTimeout(400);
        d.closedByOutside = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
        await page.keyboard.press('Escape').catch(()=>{});
        await page.waitForTimeout(300);
      }
    }
    d.consoleErrors = cerrs; d.pageErrors = perrs;
    results['admin-dialog' + w] = d;
    await ctx.close();
  }

  fs.writeFileSync(path.join(OUT, 'probe-results.json'), JSON.stringify(results, null, 1));
  console.log(JSON.stringify(results, null, 1).slice(0, 20000));
} finally {
  await browser.close();
}
