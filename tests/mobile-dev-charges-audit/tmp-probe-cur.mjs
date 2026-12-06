import { chromium } from 'playwright';
import fs from 'node:fs';
const cookies = JSON.parse(fs.readFileSync('tests/mobile-dev-charges-audit/_cookies.json', 'utf8'));
const bmr = JSON.parse(fs.readFileSync('tests/mobile-dev-charges-audit/_bmr.json', 'utf8')).bmrId;
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
await ctx.addCookies(cookies);
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(String(e.message || e).slice(0, 120)));
await p.goto('http://localhost:3000/bmrs/' + bmr + '?tab=dev-charges', { waitUntil: 'domcontentloaded', timeout: 60000 });
await p.waitForTimeout(2500);
const info = await p.evaluate(() => {
  const q = (s) => document.querySelector(s);
  return {
    url: location.href.slice(0, 140),
    h1: (q('main h1') || { textContent: '' }).textContent.slice(0, 100),
    mainTxt: (q('main') || { innerText: '' }).innerText.slice(0, 500),
    deW: document.documentElement.scrollWidth,
    deC: document.documentElement.clientWidth,
    wins: [window.innerWidth, window.innerHeight],
    sectionSelect: !!document.querySelector('button[aria-label="BMR section"]'),
    tabRailLinks: document.querySelectorAll('main a[href*="tab="]').length,
    devTablePresent: !!([...document.querySelectorAll('main table')].find((t) => /Label/.test(t.textContent || ''))),
    addBtn: (() => { const b = [...document.querySelectorAll('main button')].find((x) => /Add/.test(x.textContent || '')); return b ? b.textContent.trim().slice(0, 30) : null; })(),
  };
});
console.log(JSON.stringify({ ...info, errs }, null, 1));
await ctx.close();
await browser.close();
