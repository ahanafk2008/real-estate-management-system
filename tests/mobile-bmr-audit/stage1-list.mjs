async (page) => {
  // ================= STAGE 1 — /bmrs list page mobile audit =================
  // Read-only browser audit: GET navigations, text entry into the page's own
  // search box and touch taps on filters/pagination. No data is mutated.
  const fs = require('fs');
  const path = require('path');
  const WORK = 'e:\\real-estate-management-system';
  const OUT = path.join(WORK, 'tests', 'mobile-bmr-audit');
  const SHOTS = path.join(OUT, 'shots');
  fs.mkdirSync(SHOTS, { recursive: true });

  const BASE = 'http://localhost:3000';
  const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';

  const PORTRAIT = [[320,568],[320,640],[360,640],[360,720],[360,780],[360,800],[375,667],[375,812],[390,844],[393,852],[393,873],[400,800],[412,869],[412,915],[414,896],[428,926],[430,932],[480,854],[480,960],[540,960]];
  const LANDSCAPE = [[568,320],[640,360],[667,375],[812,375],[844,390],[852,393],[915,412],[932,430]];
  const ALL = PORTRAIT.concat(LANDSCAPE);
  const DEEP = [[320,568],[360,640],[375,812],[390,844],[412,915],[430,932],[480,960],[568,320],[640,360],[932,430]];

  const browser = page.context().browser();
  const cookies = await page.context().cookies();

  // -------- in-page measurement (runs inside the emulated browser) --------
  function measure(o) {
    const vw = o.vw, vh = o.vh;
    const de = document.documentElement;
    const isClipper = (el) => {
      const s = getComputedStyle(el);
      return s.overflowX === 'auto' || s.overflowX === 'scroll' || s.overflowX === 'hidden' || s.overflowX === 'clip';
    };
    const clipAncestor = (el) => {
      let p = el.parentElement;
      while (p && p !== de && p !== document.body) {
        if (isClipper(p)) return p;
        p = p.parentElement;
      }
      return null;
    };
    const vis = (el) => {
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };
    const txt = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const out = {
      docOverflow: Math.max(0, de.scrollWidth - de.clientWidth),
      siteOverflow: [], offscreenControls: [], clippedText: [],
      scrolledContainers: [], fixedSticky: [], mainRect: null
    };
    const main = document.querySelector('main');
    if (main) {
      const r = main.getBoundingClientRect();
      out.mainRect = { left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width) };
    }
    for (const el of document.querySelectorAll('main *')) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1.5 || r.left < -1.5) {
        if (clipAncestor(el)) continue;
        out.siteOverflow.push({ tag: el.tagName, cls: String(el.className).slice(0, 70), left: Math.round(r.left), right: Math.round(r.right), text: txt(el) });
        if (out.siteOverflow.length >= 6) break;
      }
    }
    for (const el of document.querySelectorAll('main a, main button, main input, main select, main textarea, header a, header button, header input')) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1.5 || r.left < -1.5) {
        out.offscreenControls.push({ tag: el.tagName, label: (el.getAttribute('aria-label') || txt(el) || '').slice(0, 40), left: Math.round(r.left), right: Math.round(r.right), clippedByAncestor: !!clipAncestor(el) });
        if (out.offscreenControls.length >= 8) break;
      }
    }
    for (const el of document.querySelectorAll('main h1, main h2, main h3, main p, main span, main dd, main dt, main td, main th, main li')) {
      if (!vis(el)) continue;
      const s = getComputedStyle(el);
      if (!(s.overflowX === 'hidden' || s.overflowX === 'clip' || s.textOverflow === 'ellipsis')) continue;
      if (el.scrollWidth > el.clientWidth + 1 && txt(el).length > 0) {
        out.clippedText.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), scrollW: el.scrollWidth, clientW: el.clientWidth, text: txt(el) });
        if (out.clippedText.length >= 8) break;
      }
    }
    for (const el of document.querySelectorAll('main *')) {
      if (!vis(el)) continue;
      const s = getComputedStyle(el);
      if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        out.scrolledContainers.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), scrollW: el.scrollWidth, clientW: el.clientWidth });
        if (out.scrolledContainers.length >= 6) break;
      }
    }
    for (const el of document.querySelectorAll('body *')) {
      if (!vis(el)) continue;
      const s = getComputedStyle(el);
      if (s.position === 'fixed' || s.position === 'sticky') {
        const r = el.getBoundingClientRect();
        out.fixedSticky.push({ tag: el.tagName, pos: s.position, cls: String(el.className).slice(0, 60), top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), w: Math.round(r.width) });
        if (out.fixedSticky.length >= 8) break;
      }
    }
    const hdr = document.querySelector('header');
    const h1 = document.querySelector('main h1');
    if (hdr && h1) {
      const hr = hdr.getBoundingClientRect();
      const r1 = h1.getBoundingClientRect();
      out.h1UnderHeader = r1.top < hr.bottom - 1;
    }
    return out;
  }
  async function ctxFor(w, h) {
    const dpr = w <= 430 ? 3 : (w <= 540 ? 2.625 : 2);
    const c = await browser.newContext({
      viewport: { width: w, height: h },
      deviceScaleFactor: dpr,
      isMobile: true,
      hasTouch: true,
      userAgent: MOBILE_UA,
      locale: 'en-US'
    });
    await c.addCookies(cookies);
    return c;
  }

  async function settle(p, expectText) {
    try { await p.waitForLoadState('domcontentloaded', { timeout: 45000 }); } catch (e) { /* keep going */ }
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const ok = await p.evaluate((t) => {
        const h1 = document.querySelector('main h1');
        if (!h1) return false;
        if (t && !h1.textContent.includes(t)) return false;
        return document.body.innerText.trim().length > 0;
      }, expectText || null).catch(() => false);
      if (ok) return true;
      await p.waitForTimeout(120);
    }
    return false;
  }

  const results = { stage: 1, base: {}, deep: {}, generatedAt: new Date().toISOString() };
  const failures = [];

  // ================= BASE PAGE — all 28 viewports =================
  for (const [w, h] of ALL) {
    const c = await ctxFor(w, h);
    const p = await c.newPage();
    const rec = { viewport: `${w}x${h}`, orientation: h > w ? 'portrait' : 'landscape' };
    try {
      await p.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
      const ok = await settle(p, 'BMR Accounts');
      rec.rendered = ok;
      rec.h1 = await p.evaluate(() => (document.querySelector('main h1') || {}).textContent || null);
      rec.mobileCards = await p.evaluate(() => document.querySelectorAll('main ul > li').length);
      rec.tableInDom = await p.evaluate(() => !!document.querySelector('main table'));
      rec.tableVisible = await p.evaluate(() => {
        const t = document.querySelector('main table');
        if (!t) return false;
        return t.closest('div') ? getComputedStyle(t.closest('div')).display !== 'none' : false;
      });
      rec.m = await p.evaluate(measure, { vw: w, vh: h });
      await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await p.waitForTimeout(300);
      const scrolled = await p.evaluate(() => {
        const de = document.documentElement;
        const btns = [...document.querySelectorAll('main ul li a')].filter((a) => a.textContent.trim().startsWith('Open'));
        const last = btns[btns.length - 1] || null;
        let hit = null, rect = null;
        if (last) {
          const r = last.getBoundingClientRect();
          rect = { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) };
          const cx = Math.min(Math.max(r.left + r.width / 2, 1), window.innerWidth - 1);
          const cy = Math.min(Math.max(r.top + r.height / 2, 1), window.innerHeight - 1);
          const top = document.elementFromPoint(cx, cy);
          hit = top ? (top === last || last.contains(top) || top.contains(last) ? 'self' : top.tagName + '.' + String(top.className).slice(0, 40)) : 'none';
        }
        return {
          scrollHeight: de.scrollHeight, scrollTop: Math.round(de.scrollTop), innerHeight: window.innerHeight,
          atBottom: de.scrollHeight - (de.scrollTop + window.innerHeight) <= 2,
          lastOpenHit: hit, lastOpenRect: rect
        };
      });
      rec.scroll = scrolled;
      await p.evaluate(() => window.scrollTo(0, 0));
      await p.waitForTimeout(200);
      const problems = [];
      if (!ok) problems.push('not-rendered');
      if (rec.m.docOverflow > 1) problems.push('doc-overflow:' + rec.m.docOverflow);
      if (rec.m.siteOverflow.length) problems.push('site-overflow');
      if (rec.m.offscreenControls.length) problems.push('offscreen-controls');
      if (rec.m.clippedText.length) problems.push('clipped-text');
      if (rec.m.h1UnderHeader) problems.push('h1-under-header');
      if (!scrolled.atBottom) problems.push('cannot-reach-bottom:' + (scrolled.scrollHeight - (scrolled.scrollTop + scrolled.innerHeight)));
      if (scrolled.lastOpenHit && scrolled.lastOpenHit !== 'self') problems.push('last-action-covered-by:' + scrolled.lastOpenHit);
      rec.problems = problems;
      if (problems.length) {
        const shot = path.join(SHOTS, `stage1-base-${w}x${h}.png`);
        await p.screenshot({ path: shot, fullPage: false });
        rec.screenshot = path.basename(shot);
        failures.push({ viewport: rec.viewport, where: 'base', problems, detail: { offscreen: rec.m.offscreenControls, clipped: rec.m.clippedText, site: rec.m.siteOverflow, scroll: scrolled, scrolledContainers: rec.m.scrolledContainers } });
      }
    } catch (e) {
      rec.error = String(e).slice(0, 300);
      failures.push({ viewport: rec.viewport, where: 'base', problems: ['error:' + rec.error] });
    } finally {
      await c.close();
    }
    results.base[`${w}x${h}`] = rec;
  }
  // ============ SEARCH / FILTERS / PAGINATION — 10 representative viewports ============
  for (const [w, h] of DEEP) {
    const c = await ctxFor(w, h);
    const p = await c.newPage();
    const rec = { viewport: `${w}x${h}`, orientation: h > w ? 'portrait' : 'landscape' };
    try {
      await p.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
      await settle(p, 'BMR Accounts');
      // ---- search ----
      const box = p.locator('main form[role="search"] input[name="q"]');
      await box.tap();
      await box.fill('Mizanur');
      await p.waitForTimeout(150);
      await box.press('Enter');
      await settle(p, 'BMR Accounts');
      rec.search = {
        url: p.url(),
        rows: await p.evaluate(() => document.querySelectorAll('main ul > li').length),
        empty: await p.evaluate(() => /No BMR accounts found/i.test(document.body.innerText)),
        m: await p.evaluate(measure, { vw: w, vh: h })
      };
      if (rec.search.m.docOverflow > 1 || rec.search.m.offscreenControls.length) {
        const shot = path.join(SHOTS, `stage1-search-${w}x${h}.png`);
        await p.screenshot({ path: shot });
        rec.search.screenshot = path.basename(shot);
        failures.push({ viewport: rec.viewport, where: 'search', problems: ['layout'], detail: { offscreen: rec.search.m.offscreenControls.slice(0, 4), clipped: rec.search.m.clippedText.slice(0, 4), doc: rec.search.m.docOverflow } });
      }
      // ---- filter chips (touch tap) ----
      await p.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
      await settle(p, 'BMR Accounts');
      const chip = p.locator('main a', { hasText: /^Cancelled$/ }).first();
      const chipBox = await chip.boundingBox();
      rec.filter = { chipSize: chipBox ? { w: Math.round(chipBox.width), h: Math.round(chipBox.height) } : null };
      await chip.tap();
      await settle(p, 'BMR Accounts');
      rec.filter.url = p.url();
      rec.filter.rows = await p.evaluate(() => document.querySelectorAll('main ul > li').length);
      rec.filter.m = await p.evaluate(measure, { vw: w, vh: h });
      if (rec.filter.m.docOverflow > 1 || rec.filter.m.offscreenControls.length) {
        const shot = path.join(SHOTS, `stage1-filter-${w}x${h}.png`);
        await p.screenshot({ path: shot });
        rec.filter.screenshot = path.basename(shot);
        failures.push({ viewport: rec.viewport, where: 'filter', problems: ['layout'], detail: { offscreen: rec.filter.m.offscreenControls.slice(0, 4) } });
      }
      // ---- pagination ----
      await p.goto(BASE + '/bmrs', { waitUntil: 'domcontentloaded', timeout: 60000 });
      await settle(p, 'BMR Accounts');
      const next = p.locator('main nav a', { hasText: /^Next$/ });
      const hasNext = await next.count();
      rec.pagination = { nextVisible: hasNext > 0 };
      if (hasNext > 0) {
        const nb = await next.first().boundingBox();
        rec.pagination.nextBox = nb ? { x: Math.round(nb.x), y: Math.round(nb.y), w: Math.round(nb.width), h: Math.round(nb.height) } : null;
        await next.first().tap();
        await settle(p, 'BMR Accounts');
        rec.pagination.url = p.url();
        rec.pagination.rows = await p.evaluate(() => document.querySelectorAll('main ul > li').length);
        rec.pagination.m = await p.evaluate(measure, { vw: w, vh: h });
        if (rec.pagination.m.docOverflow > 1 || rec.pagination.m.offscreenControls.length) {
          const shot = path.join(SHOTS, `stage1-page2-${w}x${h}.png`);
          await p.screenshot({ path: shot });
          rec.pagination.screenshot = path.basename(shot);
          failures.push({ viewport: rec.viewport, where: 'pagination', problems: ['layout'], detail: { offscreen: rec.pagination.m.offscreenControls.slice(0, 4) } });
        }
      } else {
        failures.push({ viewport: rec.viewport, where: 'pagination', problems: ['next-not-found'] });
      }
    } catch (e) {
      rec.error = String(e).slice(0, 300);
      failures.push({ viewport: rec.viewport, where: 'deep', problems: ['error:' + rec.error] });
    } finally {
      await c.close();
    }
    results.deep[`${w}x${h}`] = rec;
  }

  results.failures = failures;
  fs.writeFileSync(path.join(OUT, 'stage1-results.json'), JSON.stringify(results, null, 1));
  const baseFails = failures.filter((f) => f.where === 'base');
  return JSON.stringify({
    ranViewports: ALL.length,
    portrait: PORTRAIT.length,
    landscape: LANDSCAPE.length,
    baseFails: baseFails.length,
    deepViewports: DEEP.length,
    deepFails: failures.filter((f) => f.where !== 'base').length,
    sample: results.base['320x568'] ? { cards: results.base['320x568'].mobileCards, tableVisible: results.base['320x568'].tableVisible, docOverflow: results.base['320x568'].m.docOverflow, fixed: results.base['320x568'].m.fixedSticky } : null,
    failures: failures.slice(0, 10)
  });
}