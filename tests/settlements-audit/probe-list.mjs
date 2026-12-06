// AUDIT-ONLY desktop probe: settlements list surfaces + pagination matrix.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const WAIT = 45000;

async function capture(page, url, label) {
  const consoleErrors = [];
  const badResponses = [];
  const onConsole = (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
  };
  const onResponse = (r) => {
    if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url().slice(0, 160)}`);
  };
  page.on('console', onConsole);
  page.on('response', onResponse);
  let status = null;
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: WAIT });
    status = resp ? resp.status() : null;
    await page.waitForTimeout(1500);
  } catch (e) {
    status = `NAV-ERROR: ${String(e.message).slice(0, 140)}`;
  }
  const data = await page.evaluate(() => {
    const txt = (el) => (el ? el.textContent.trim().replace(/\s+/g, ' ') : null);
    const h1 = document.querySelector('main h1');
    const main = document.querySelector('main');
    const rows = Array.from(document.querySelectorAll('main table tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.trim().replace(/\s+/g, ' '))
    );
    const cards = Array.from(document.querySelectorAll('main ul > li')).map((li) =>
      li.textContent.trim().replace(/\s+/g, ' ')
    );
    const pager = txt(document.querySelector('main nav'));
    const paginationLinks = Array.from(document.querySelectorAll('main nav a')).map((a) => a.getAttribute('href'));
    const detailLinks = Array.from(document.querySelectorAll('main a[href*="/financial/settlements/"]'))
      .map((a) => a.getAttribute('href'))
      .filter((h) => /\/financial\/settlements\/[0-9a-fA-F-]{10,}$/.test(h || ''));
    const firstP = document.querySelector('main p.text-sm, main p');
    return {
      h1: txt(h1),
      subtitle: h1 && h1.parentElement ? txt(h1.parentElement.querySelector('p')) : null,
      firstParagraph: txt(firstP),
      emptyStateTitle: txt(document.querySelector('main h2, main [class*="empty"]')),
      bodyHead: document.body.innerText.slice(0, 700),
      rows,
      cardCount: cards.length,
      cardFirst: cards[0] || null,
      pager,
      paginationLinks,
      detailLinks,
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      docClientWidth: document.documentElement.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      mainScrollWidth: main ? main.scrollWidth : null,
      mainClientWidth: main ? main.clientWidth : null,
      tableScroll: (() => {
        const w = document.querySelector('main .overflow-x-auto');
        return w ? { clientWidth: w.clientWidth, scrollWidth: w.scrollWidth } : null;
      })(),
      pagerVisible: !!document.querySelector('main nav'),
    };
  });
  page.off('console', onConsole);
  page.off('response', onResponse);
  return { label, url, status, ...data, consoleErrors, badResponses };
}

async function main() {
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  const ctx = await desktopCtx(browser, cookies, 1280, 800);
  const page = await ctx.newPage();
  let probe = await capture(page, `${BASE}/financial/settlements`, 'probe-session');
  if (probe.status === 200 && /Sign in/i.test(probe.bodyHead)) {
    await ctx.close();
    cookies = await login(browser);
    const c2 = await desktopCtx(browser, cookies, 1280, 800);
    page = await c2.newPage();
    probe = await capture(page, `${BASE}/financial/settlements`, 'probe-session');
  }
  writeJson('probe-session.json', probe);
  console.log(JSON.stringify({
    status: probe.status,
    h1: probe.h1,
    subtitle: probe.subtitle,
    rowCount: probe.rows.length,
    cardCount: probe.cardCount,
    pager: probe.pager,
    detailLinks: probe.detailLinks,
    innerWidth: probe.innerWidth,
    docScrollWidth: probe.docScrollWidth,
    docClientWidth: probe.docClientWidth,
    consoleErrors: probe.consoleErrors,
    badResponses: probe.badResponses,
    bodyHead: probe.bodyHead.slice(0, 300),
  }, null, 1));
  await browser.close();
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
