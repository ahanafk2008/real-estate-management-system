// Add-document dialog deep probe at 320/390 (admin, empty BMR).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
const ROOT = 'e:\\real-estate-management-system';
const OUT = path.join(ROOT, 'tests', 'mobile-documents-audit');
const BASE = 'http://localhost:3000';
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
const browser = await chromium.launch();
const results = {};
try {
  const secret = fs.readFileSync(path.join(ROOT, 'scripts', '_mfa_secret.txt'), 'utf8').trim();
  const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p0 = await ctx0.newPage();
  await p0.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await p0.fill('input[name="email"]', 'admin@rems-dev.test');
  await p0.fill('input[name="password"]', 'password123');
  await p0.click('button[type="submit"]');
  await p0.waitForURL(/mfa-challenge/, { timeout: 60000 });
  await p0.getByRole('textbox', { name: 'Verification code' }).fill(totp(secret));
  await p0.getByRole('button', { name: 'Verify' }).click();
  await p0.waitForURL(/\/dashboard/, { timeout: 60000 });
  const cookies = await ctx0.cookies();
  await ctx0.close();
  const EMPTY = '34cb76b8-a669-4f73-b002-288fe0d2cc4d';
  for (const w of [320, 390]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true });
    await ctx.addCookies(cookies);
    const page = await ctx.newPage();
    const cerrs = [], perrs = [];
    page.on('console', (m) => { if (m.type() === 'error') cerrs.push(m.text().slice(0,200)); });
    page.on('pageerror', (e) => perrs.push(String(e).slice(0,200)));
    await page.goto(`${BASE}/bmrs/${EMPTY}?tab=documents`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { timeout: 20000 });
    await page.waitForTimeout(600);
    const d = {};
    const addBtn = page.locator('main button:visible').filter({ hasText: /Add document/ }).first();
    d.addCount = await addBtn.count();
    await addBtn.scrollIntoViewIfNeeded().catch(()=>{});
    await addBtn.click({ timeout: 10000 });
    await page.locator('[role="dialog"][data-state="open"]').waitFor({ state: 'visible', timeout: 10000 }).catch(()=>{});
    await page.waitForTimeout(500);
    d.dlg = await page.evaluate(() => {
      const vw = innerWidth, vh = innerHeight;
      const dlg = [...document.querySelectorAll('[role="dialog"]')].find((el) => el.getAttribute('data-state') === 'open' && /Add document/i.test(el.textContent || '')) || document.querySelector('[role="dialog"][data-state="open"]');
      if (!dlg) return { found: false, count: document.querySelectorAll('[role="dialog"]').length };
      const panel = dlg.querySelector('.sheet-panel');
      const rp = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), t: Math.round(r.top), b: Math.round(r.bottom) }; };
      const vis = (el) => { const s = getComputedStyle(el); if (s.display==='none'||s.visibility==='hidden') return false; const r = el.getBoundingClientRect(); return r.width>0.5&&r.height>0.5; };
      const body = panel.querySelector('.overflow-y-auto');
      // every field rect
      const trigger = dlg.querySelector('button[aria-label="Document type"]');
      const fileInput = dlg.querySelector('input[type="file"]');
      const btns = [...dlg.querySelectorAll('button')].filter((b)=>/Cancel|Upload|Close/i.test(b.textContent||'')).map((b)=>({text:(b.textContent||'').trim().slice(0,20),rect:rp(b),inView:b.getBoundingClientRect().bottom<=vh+1&&b.getBoundingClientRect().top>=-1&&b.getBoundingClientRect().left>=-1&&b.getBoundingClientRect().right<=vw+1}));
      // validation text node?
      return {
        found: true, panel: rp(panel),
        inH: panel.getBoundingClientRect().left>=-1&&panel.getBoundingClientRect().right<=vw+1,
        inV: panel.getBoundingClientRect().top>=-1&&panel.getBoundingClientRect().bottom<=vh+1,
        panelOverX: Math.max(0, panel.scrollWidth-panel.clientWidth),
        docOver: Math.max(0, document.documentElement.scrollWidth-document.documentElement.clientWidth),
        trigger: trigger?rp(trigger):null, triggerVis: trigger?vis(trigger):false,
        file: fileInput?rp(fileInput):null, fileInH: fileInput?(fileInput.getBoundingClientRect().left>=-1&&fileInput.getBoundingClientRect().right<=vw+1):false,
        btns,
        bodyCanScroll: body?(body.scrollHeight>body.clientHeight+1):null,
        bodyH: body?rp(body):null,
        header: (()=>{const h=dlg.querySelector('h3');return h?(h.textContent||'').slice(0,40):null;})(),
        vw, vh,
      };
    });
    console.log(`w=${w} dlg=` + JSON.stringify(d.dlg, null, 1));
    await page.screenshot({ path: path.join(OUT, `dlg-${w}.png`) }).catch(()=>{});
    // empty submit → validation
    await page.locator('[role="dialog"][data-state="open"] button').filter({ hasText: /^Upload/ }).first().click({timeout:5000}).catch(()=>{});
    await page.waitForTimeout(400);
    d.validation = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"][data-state="open"]');
      const alert = dlg ? dlg.querySelector('[role="alert"]') : null;
      const rp = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width) }; };
      return alert ? { text: (alert.textContent||'').slice(0,120), rect: rp(alert), inH: alert.getBoundingClientRect().left>=-1&&alert.getBoundingClientRect().right<=innerWidth+1, docOver: Math.max(0, document.documentElement.scrollWidth-document.documentElement.clientWidth) } : { text: null };
    });
    console.log(`w=${w} validation=` + JSON.stringify(d.validation));
    await page.screenshot({ path: path.join(OUT, `dlg-validation-${w}.png`) }).catch(()=>{});
    // dropdown
    const trigger = page.locator('[role="dialog"][data-state="open"] button[aria-label="Document type"]').first();
    await trigger.click({ timeout: 5000 }).catch(()=>{});
    await page.waitForTimeout(400);
    d.listbox = await page.evaluate(() => {
      const lb = document.querySelector('[role="listbox"]');
      if (!lb) return { found: false };
      const r = lb.getBoundingClientRect();
      return { found: true, rect: { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), t: Math.round(r.top), b: Math.round(r.bottom) }, inH: r.left>=-1&&r.right<=innerWidth+1, inV: r.top>=-1&&r.bottom<=innerHeight+1, scrollable: lb.scrollHeight>=lb.clientHeight-1, docOver: Math.max(0, document.documentElement.scrollWidth-document.documentElement.clientWidth) };
    });
    console.log(`w=${w} listbox=` + JSON.stringify(d.listbox));
    await page.screenshot({ path: path.join(OUT, `dlg-listbox-${w}.png`) }).catch(()=>{});
    // select option
    const opt = page.getByRole('option', { name: 'Booking form' });
    if (await opt.count()) { await opt.click({timeout:5000}).catch(()=>{}); await page.waitForTimeout(300); }
    d.afterSelect = await page.evaluate(() => {
      const t = document.querySelector('[role="dialog"][data-state="open"] button[aria-label="Document type"]');
      return t ? (t.textContent||'').replace(/\s+/g,' ').trim().slice(0,40) : null;
    });
    console.log(`w=${w} afterSelect=` + d.afterSelect);
    // long filename
    try {
      const longName = 'a'.repeat(120) + '-audit-probe-long-filename-document.pdf';
      const tmpPath = path.join(OUT, longName);
      fs.writeFileSync(tmpPath, '%PDF-1.4 probe');
      await page.locator('[role="dialog"][data-state="open"] input[type="file"]').setInputFiles(tmpPath, { timeout: 5000 }).catch((e)=>(d.setFileErr=String(e).slice(0,160)));
      await page.waitForTimeout(400);
      d.longFile = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"][data-state="open"]');
        const panel = dlg ? dlg.querySelector('.sheet-panel') : null;
        const input = dlg ? dlg.querySelector('input[type="file"]') : null;
        const r = input ? input.getBoundingClientRect() : null;
        return {
          panelOver: panel ? Math.max(0, panel.scrollWidth-panel.clientWidth) : -1,
          docOver: Math.max(0, document.documentElement.scrollWidth-document.documentElement.clientWidth),
          inputRect: r?{l:Math.round(r.left),r:Math.round(r.right),w:Math.round(r.width)}:null,
          vw: innerWidth,
          dlgText: dlg ? (dlg.textContent||'').replace(/\s+/g,' ').trim().slice(0,300) : null,
        };
      });
      console.log(`w=${w} longFile=` + JSON.stringify(d.longFile));
      await page.screenshot({ path: path.join(OUT, `dlg-longfile-${w}.png`) }).catch(()=>{});
      fs.rmSync(tmpPath, { force: true });
    } catch(e) { d.longFileErr = String(e).slice(0,200); }
    // footer reachability after scrolling body to bottom
    d.footer = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"][data-state="open"]');
      const panel = dlg ? dlg.querySelector('.sheet-panel') : null;
      const body = panel ? panel.querySelector('.overflow-y-auto') : null;
      if (body) body.scrollTop = body.scrollHeight;
      const btn = dlg ? [...dlg.querySelectorAll('button')].find((b)=>/Upload/.test(b.textContent||'')) : null;
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return { rect: { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) }, inView: r.top>=-1&&r.bottom<=innerHeight+1&&r.left>=-1&&r.right<=innerWidth+1 };
    });
    console.log(`w=${w} footer=` + JSON.stringify(d.footer));
    // Cancel
    await page.locator('[role="dialog"][data-state="open"] button').filter({ hasText: /^Cancel/ }).first().click({timeout:5000}).catch(()=>{});
    await page.waitForTimeout(400);
    d.byCancel = await page.evaluate(() => !document.querySelector('[role="dialog"][data-state="open"]'));
    console.log(`w=${w} byCancel=` + d.byCancel);
    // reopen Esc
    await addBtn.click({ timeout: 5000 }).catch(()=>{});
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape').catch(()=>{});
    await page.waitForTimeout(400);
    d.byEsc = await page.evaluate(() => !document.querySelector('[role="dialog"][data-state="open"]'));
    console.log(`w=${w} byEsc=` + d.byEsc);
    // reopen outside
    await addBtn.click({ timeout: 5000 }).catch(()=>{});
    await page.waitForTimeout(400);
    await page.mouse.click(6, 6).catch(()=>{});
    await page.waitForTimeout(400);
    d.byOutside = await page.evaluate(() => !document.querySelector('[role="dialog"][data-state="open"]'));
    console.log(`w=${w} byOutside=` + d.byOutside);
    await page.keyboard.press('Escape').catch(()=>{});
    await page.waitForTimeout(300);
    d.cerrs = cerrs; d.perrs = perrs;
    results['w'+w] = d;
    await ctx.close();
  }
  fs.writeFileSync(path.join(OUT, 'probe-dialog-results.json'), JSON.stringify(results, null, 1));
} finally { await browser.close(); }
