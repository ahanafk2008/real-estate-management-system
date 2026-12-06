import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = 'e:\\real-estate-management-system';
const OUT = path.join(ROOT, 'tests', 'mobile-dev-charges-audit');
const BASE = 'http://localhost:3000';
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';
const BMR = JSON.parse(fs.readFileSync(path.join(OUT, '_bmr.json'), 'utf8')).bmrId;
const cookies = JSON.parse(fs.readFileSync(path.join(OUT, '_cookies.json'), 'utf8'));

const REQUIRED_MOBILE = [320, 360, 375, 390, 393, 402, 428, 430, 440];
const VH = 844;

function mobileCtx(browser, w, h) {
  return browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: w <= 430 ? 3 : 2,
    isMobile: true,
    hasTouch: true,
    userAgent: MOBILE_UA,
    locale: 'en-US',
  });
}

const browser = await chromium.launch({ headless: true });
const rows = [];
for (const w of REQUIRED_MOBILE) {
  const ctx = await mobileCtx(browser, w, VH);
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  const led = { consoleErrs: [], pageErrs: [], bad: [] };
  page.on('console', (m) => { if (m.type() === 'error') led.consoleErrs.push(m.text().slice(0, 160)); });
  page.on('pageerror', (e) => led.pageErrs.push(String((e && e.message) || e).slice(0, 160)));
  page.on('response', (r) => { const s = r.status(); if (s >= 400) led.bad.push(s + ' ' + r.url().slice(0, 120)); });
  await page.goto(BASE + '/bmrs/' + BMR + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2200);
  const base = await page.evaluate((vw) => {
    const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
    const de = document.documentElement;
    const docOverflow = Math.max(0, de.scrollWidth - de.clientWidth);
    // Dev-charges table geometry (Label/Due header)
    const tables = [...document.querySelectorAll('main table')];
    const dev = tables.find((t) => /Label/.test(t.textContent || ''));
    const devRect = dev ? R(dev) : null;
    const devScroll = dev ? (() => { const w = dev.closest('.overflow-x-auto') || dev.parentElement; return w ? { cls: String(w.className).slice(0, 80), scrollW: w.scrollWidth, clientW: w.clientWidth } : null; })() : null;
    // Offscreen INTERACTIVE controls (approximation of the audit measureFn): visible main/header controls outside the viewport and NOT inside a clipped scroll ancestor
    const isClipper = (el) => { const s = getComputedStyle(el); return ['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX); };
    const clipAncestor = (el) => { let p = el.parentElement; while (p && p !== de && p !== document.body) { if (isClipper(p)) return true; p = p.parentElement; } return false; };
    const vis = (el) => { const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 1.5 && r.height > 1.5; };
    const offscreen = [];
    for (const el of document.querySelectorAll('main a, main button, main input, header a, header button, header input')) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1.5 || r.left < -1.5) {
        if (clipAncestor(el)) continue;
        offscreen.push({ tag: el.tagName, label: ((el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim()).slice(0, 40), l: Math.round(r.left), r: Math.round(r.right) });
        if (offscreen.length >= 8) break;
      }
    }
    // Section nav: dropdown trigger (uncommitted section-nav.tsx) vs legacy rail links
    const sectionTrigger = document.querySelector('button[aria-label="BMR section"]');
    const railLinks = [...document.querySelectorAll('main a')].filter((a) => /tab=/.test(a.getAttribute('href') || ''));
    // Small touch targets among tab primary controls
    const small = [];
    for (const el of document.querySelectorAll('main button, main a')) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 32 && r.width > 2) { small.push({ tag: el.tagName, text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24), h: Math.round(r.height), w: Math.round(r.width) }); if (small.length >= 6) break; }
    }
    return { docOverflow, devRect, devScroll, offscreen, sectionTrigger: sectionTrigger ? R(sectionTrigger) : null, railLinkCount: railLinks.length, small };
  }, w);
  rows.push({ w, base, led });
  console.log(w + ' docOverflow=' + base.docOverflow + ' devTableW=' + (base.devRect ? base.devRect.w : 'none') + ' devScrollW=' + (base.devScroll ? base.devScroll.scrollW + '/' + base.devScroll.clientW : 'none') + ' offscreen=' + base.offscreen.length + ' sectionTrigger=' + (base.sectionTrigger ? base.sectionTrigger.w + 'x' + base.sectionTrigger.h : 'ABSENT') + ' railLinks=' + base.railLinkCount + ' errs=' + (led.consoleErrs.length + led.pageErrs.length + led.bad.length));
  await ctx.close();
}
fs.writeFileSync(path.join(OUT, 'tmp-cur-audit.json'), JSON.stringify(rows, null, 1));
await browser.close();
