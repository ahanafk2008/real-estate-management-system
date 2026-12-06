import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const OUT = path.join('e:\\real-estate-management-system', 'tests', 'mobile-dev-charges-audit');
const BASE = 'http://localhost:3000';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';
const BMR = JSON.parse(fs.readFileSync(path.join(OUT, '_bmr.json'), 'utf8')).bmrId;
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, '_cookies.json'), 'utf8'));
const browser = await chromium.launch({ headless: true });
// Short landscape viewport: dialog max-h clamp + footer reachability under vertical pressure
for (const [w, h] of [[568, 320], [844, 390]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA, locale: 'en-US' });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  await page.goto(BASE + '/bmrs/' + BMR + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2200);
  await page.locator('main button').filter({ hasText: /^Edit$/ }).first().click({ timeout: 10000 });
  await page.waitForTimeout(1200);
  const ed = await page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].find((x) => /Edit development charge/.test((x.querySelector('h3') || { textContent: '' }).textContent || ''));
    if (!d) return { open: false };
    const panel = d.querySelector('.sheet-panel') || d;
    const r = panel.getBoundingClientRect();
    const body = d.querySelector('.overflow-y-auto');
    const bb = body ? body.getBoundingClientRect() : null;
    const btns = [...d.querySelectorAll('button')].filter((b) => /Cancel|Save Changes/.test(b.textContent || '')).map((b) => { const q = b.getBoundingClientRect(); return { t: b.textContent.trim().slice(0, 12), inV: q.top >= -1 && q.bottom <= window.innerHeight + 1, b: Math.round(q.bottom) }; });
    return { vw: window.innerWidth, vh: window.innerHeight, panel: { t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) }, inV: r.top >= -1 && r.bottom <= window.innerHeight + 1, bodyH: bb ? Math.round(bb.height) : null, bodyScrollH: body ? body.scrollHeight : null, scrollable: body ? body.scrollHeight > body.clientHeight + 1 : null, btns };
  });
  console.log(w + 'x' + h + ' EDIT-SHORT=' + JSON.stringify(ed));
  // scroll body to bottom then verify footer still pinned + panel still in viewport
  await page.evaluate(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find((x) => /Edit development charge/.test((x.querySelector('h3') || { textContent: '' }).textContent || '')); const b = d ? d.querySelector('.overflow-y-auto') : null; if (b) b.scrollTop = b.scrollHeight; });
  await page.waitForTimeout(400);
  const bot = await page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].find((x) => /Edit development charge/.test((x.querySelector('h3') || { textContent: '' }).textContent || ''));
    const panel = d ? (d.querySelector('.sheet-panel') || d) : null;
    const r = panel ? panel.getBoundingClientRect() : null;
    const btns = d ? [...d.querySelectorAll('button')].filter((b) => /Cancel|Save Changes/.test(b.textContent || '')).map((b) => { const q = b.getBoundingClientRect(); return { t: b.textContent.trim().slice(0, 12), inV: q.top >= -1 && q.bottom <= window.innerHeight + 1 }; }) : [];
    return r ? { inV: r.top >= -1 && r.bottom <= window.innerHeight + 1, btns } : null;
  });
  console.log(w + 'x' + h + ' EDIT-SHORT-BOTTOM=' + JSON.stringify(bot));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await ctx.close();
}
await browser.close();
