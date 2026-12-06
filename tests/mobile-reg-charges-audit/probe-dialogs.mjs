// Title-scoped dialog probes (the AppShell mobile drawer is a permanently
// mounted role="dialog", so bare selectors measure the wrong element — see
// tests/mobile-installments-audit findings FP1).
import { chromium } from 'playwright';
import crypto from 'node:crypto';
import { login, mobileCtx, writeJson, shot, BASE, OUT } from './lib.mjs';
import fs from 'node:fs';
import path from 'node:path';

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

// In-page: facts for the dialog whose <h3> contains `title`.
function dlgFacts(title) {
  const vw = innerWidth, vh = innerHeight;
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const out = { vw, vh };
  const dialogs = [...document.querySelectorAll('[role="dialog"]')];
  out.dialogCount = dialogs.length;
  const dlg = dialogs.find((d) => {
    const h3 = d.querySelector('h3');
    return h3 && (T(h3) || '').includes(title);
  }) || null;
  out.found = !!dlg;
  if (!dlg) return out;
  out.inert = dlg.hasAttribute('inert');
  const panel = dlg.querySelector('.sheet-panel');
  out.panel = panel ? R(panel) : null;
  out.inH = panel ? (() => { const r = panel.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })() : false;
  out.inV = panel ? (() => { const r = panel.getBoundingClientRect(); return r.top >= -1 && r.bottom <= vh + 1; })() : false;
  out.overflowX = panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : 0;
  out.btns = panel
    ? [...panel.querySelectorAll('button')].map((b) => {
        const r = b.getBoundingClientRect();
        return { text: (T(b) || b.getAttribute('aria-label') || '').slice(0, 26), rect: R(b), inView: r.bottom <= vh + 1 && r.top >= -1 && r.left >= -1 && r.right <= vw + 1 };
      })
    : [];
  out.bodyOverflow = document.body.style.overflow;
  const footers = panel ? [...panel.querySelectorAll('div.border-t')] : [];
  const footer = footers.find((f) => /Cancel/.test(f.textContent || ''));
  out.footer = footer ? { rect: R(footer), inView: footer.getBoundingClientRect().bottom <= vh + 1 && footer.getBoundingClientRect().top >= -1 } : null;
  const listbox = document.querySelector('[role="listbox"]');
  out.listbox = listbox
    ? { rect: R(listbox), inH: (() => { const r = listbox.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })(), inV: (() => { const r = listbox.getBoundingClientRect(); return r.top >= -1 && r.bottom <= vh + 1; })() }
    : null;
  return out;
}

const TITLE = {
  add: 'Add registration charge',
  edit: 'Edit registration charge',
  details: 'Registration Charge Details',
  void: 'Void registration charge',
};

function hasTitle(page, title) {
  return page.evaluate((t) => [...document.querySelectorAll('[role="dialog"]')].some((x) => ((x.querySelector('h3') || {}).textContent || '').includes(t)), title);
}

async function runStack(page, results, tag, keys) {
  const d = {};
  if (keys.includes('add')) {
    const addBtn = page.locator('main button:visible').filter({ hasText: /Add charge/ }).first();
    await addBtn.click({ timeout: 10000 });
    await page.waitForSelector(`[role="dialog"]:has(h3:text("${TITLE.add}"))`, { timeout: 10000 });
    await page.waitForTimeout(350);
    d.add = await page.evaluate(dlgFacts, TITLE.add);
    await shot(page, `${tag}-add.png`);
    const trigger = page.locator(`[role="dialog"]:has(h3:text("${TITLE.add}")) button[aria-haspopup="listbox"]`).first();
    if (await trigger.count()) {
      await trigger.click({ timeout: 5000 });
      await page.waitForTimeout(400);
      d.addListbox = await page.evaluate(dlgFacts, TITLE.add);
      await shot(page, `${tag}-add-listbox.png`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      d.listboxClosedByEsc = await page.evaluate(() => !document.querySelector('[role="listbox"]'));
      d.addStillOpenAfterListboxEsc = await hasTitle(page, TITLE.add);
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    d.addClosedByEsc = !(await hasTitle(page, TITLE.add));
    await addBtn.click({ timeout: 5000 });
    await page.waitForSelector(`[role="dialog"]:has(h3:text("${TITLE.add}"))`, { timeout: 10000 });
    await page.waitForTimeout(350);
    await page.mouse.click(4, 4);
    await page.waitForTimeout(500);
    d.addClosedByOutside = !(await hasTitle(page, TITLE.add));
  }

  if (keys.includes('details')) {
    const title = page.locator('main ul.lg\\:hidden li button:visible').first();
    await title.click({ timeout: 10000 });
    await page.waitForSelector(`[role="dialog"]:has(h3:text("${TITLE.details}"))`, { timeout: 12000 });
    await page.waitForTimeout(1400);
    d.details = await page.evaluate(dlgFacts, TITLE.details);
    await shot(page, `${tag}-details.png`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    d.detailsClosedByEsc = !(await hasTitle(page, TITLE.details));
  }

  if (keys.includes('edit')) {
    const editBtn = page.locator('main button:visible').filter({ hasText: /^Edit$/ }).first();
    d.editBtn = await editBtn.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; });
    await editBtn.click({ timeout: 10000 });
    await page.waitForSelector(`[role="dialog"]:has(h3:text("${TITLE.edit}"))`, { timeout: 10000 });
    await page.waitForTimeout(400);
    d.edit = await page.evaluate(dlgFacts, TITLE.edit);
    await shot(page, `${tag}-edit.png`);
    const trigger = page.locator(`[role="dialog"]:has(h3:text("${TITLE.edit}")) button[aria-haspopup="listbox"]`).first();
    if (await trigger.count()) {
      await trigger.click({ timeout: 5000 });
      await page.waitForTimeout(400);
      d.editListbox = await page.evaluate(dlgFacts, TITLE.edit);
      await shot(page, `${tag}-edit-listbox.png`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    d.editClosedByEsc = !(await hasTitle(page, TITLE.edit));
  }

  if (keys.includes('void')) {
    const voidBtn = page.locator('main button:visible').filter({ hasText: /^Void$/ }).first();
    if (await voidBtn.count()) {
      d.voidBtn = await voidBtn.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; });
      const enabled = await voidBtn.isEnabled().catch(() => false);
      d.voidBtnEnabled = enabled;
      if (enabled) {
        await voidBtn.click({ timeout: 10000 });
        await page.waitForSelector(`[role="dialog"]:has(h3:text("${TITLE.void}"))`, { timeout: 10000 });
        await page.waitForTimeout(400);
        d.void = await page.evaluate(dlgFacts, TITLE.void);
        await shot(page, `${tag}-void.png`);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
        d.voidClosedByEsc = !(await hasTitle(page, TITLE.void));
      }
    } else {
      d.voidMissing = true;
    }
  }

  const st = page.getByRole('button', { name: 'BMR section' });
  if (await st.count()) {
    await st.click({ timeout: 5000 });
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
  results[tag] = d;
}

async function adminLogin(browser) {
  const secret = fs.readFileSync(path.join('e:\\real-estate-management-system', 'scripts', '_mfa_secret.txt'), 'utf8').trim();
  const ctx = await (await browser.newContext({ viewport: { width: 1280, height: 800 } }));
  const page = await ctx.newPage();
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('input[name="email"]', 'admin@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/mfa-challenge/, { timeout: 60000 });
  await page.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/dashboard/, { timeout: 60000 });
  const cookies = await ctx.cookies();
  await ctx.close();
  return cookies;
}

const browser = await chromium.launch();
const results = {};
try {
  const bmrId = JSON.parse(fs.readFileSync(path.join(OUT, '_bmr.json'), 'utf8')).bmrId;
  const url = `${BASE}/bmrs/${bmrId}?tab=registration-charges`;

  // Staff: Add / Details / Edit / section at 320, 390, 440.
  const staff = await login(browser);
  for (const w of [320, 390, 440]) {
    const ctx = await mobileCtx(browser, staff, w);
    const page = await ctx.newPage();
    const cerrs = [], perrs = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => perrs.push(String(e).slice(0, 160)));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(700);
    await runStack(page, results, 'staff' + w, ['add', 'details', 'edit']);
    results['staff' + w].consoleErrors = cerrs;
    results['staff' + w].pageErrors = perrs;
    await ctx.close();
  }

  // Admin: Void dialog + 4-button card cluster at 320, 390. Prefer a BMR whose
  // registration charge is UNPAID so the admin Void action is actually enabled
  // (a charge with recorded payments is correctly disabled by business rules).
  const admin = await adminLogin(browser);
  let voidBmrId = bmrId;
  {
    const ctx = await (await browser.newContext({ viewport: { width: 1280, height: 800 } }));
    await ctx.addCookies(admin);
    const page = await ctx.newPage();
    await page.goto(BASE + '/financial/registration-charges', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(800);
    const unpaid = await page.evaluate(() => {
      const lis = [...document.querySelectorAll('main ul.lg\\:hidden li')];
      const row = lis.find((li) => /Unpaid/i.test(li.textContent || ''));
      if (!row) return null;
      const a = [...row.querySelectorAll('a')].find((x) => /^\/bmrs\//.test(x.getAttribute('href') || ''));
      return a ? a.getAttribute('href').split('/').pop() : null;
    });
    if (unpaid) voidBmrId = unpaid;
    results._voidBmr = { bmrId: voidBmrId, preferred: !!unpaid };
    fs.writeFileSync(path.join(OUT, '_void-bmr.json'), JSON.stringify({ bmrId: voidBmrId, preferred: !!unpaid }));
    await ctx.close();
  }
  for (const w of [320, 390]) {
    const ctx = await mobileCtx(browser, admin, w);
    const page = await ctx.newPage();
    const cerrs = [], perrs = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => perrs.push(String(e).slice(0, 160)));
    await page.goto(`${BASE}/bmrs/${voidBmrId}?tab=registration-charges`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(700);
    results['adminCard' + w] = await page.evaluate(() => {
      const ul = document.querySelector('main ul.lg\\:hidden');
      const li = ul ? ul.querySelector('li') : null;
      const vis = (el) => { const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0.5 && r.height > 0.5; };
      const T = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
      return li ? [...li.querySelectorAll('button')].filter(vis).map((b) => { const r = b.getBoundingClientRect(); return { text: T(b).slice(0, 24), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) }; }) : null;
    });
    await runStack(page, results, 'admin' + w, ['void', 'details']);
    results['admin' + w].consoleErrors = cerrs;
    results['admin' + w].pageErrors = perrs;
    await ctx.close();
  }

  writeJson('dialog-probe-results.json', results);
  console.log(JSON.stringify(results, null, 1));
} finally {
  writeJson('dialog-probe-results.json', results);
  await browser.close();
}

