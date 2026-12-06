// AUDIT-ONLY mobile forensic sweep for Settlements.
// Read-only navigation + opening/closing dialogs and dropdowns. The settlement
// CONFIRM button is never clicked (no financial mutation).
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, OUT, SHOTS, mobileCtx, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const VIEWPORTS = [[320, 568], [360, 640], [375, 667], [390, 844], [414, 896]];

export async function measure(page) {
  return page.evaluate(() => {
    const offenders = [];
    const de = document.documentElement;
    const vw = window.innerWidth;
    for (const el of Array.from(document.querySelectorAll('main *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.position === 'fixed') continue;
      const rightOver = Math.round(r.right - vw);
      const selfOver = el.scrollWidth - el.clientWidth;
      if (rightOver > 1 || (selfOver > 1 && style.overflowX === 'visible')) {
        offenders.push({
          tag: el.tagName.toLowerCase(),
          cls: (el.className || '').toString().slice(0, 90),
          text: (el.textContent || '').trim().slice(0, 60),
          rightOver, selfOver, overflowX: style.overflowX,
        });
      }
    }
    return {
      innerWidth: vw,
      innerHeight: window.innerHeight,
      docScrollWidth: de.scrollWidth,
      docClientWidth: de.clientWidth,
      pageOverflow: de.scrollWidth - de.clientWidth,
      offenders: offenders.slice(0, 12),
      offenderCount: offenders.length,
      moneyCells: Array.from(document.querySelectorAll('main .tabular-nums, main td'))
        .map((el) => ({ t: (el.textContent || '').trim().slice(0, 24), right: Math.round(el.getBoundingClientRect().right) }))
        .filter((m) => m.right > vw + 1).slice(0, 6),
      pagerExists: !!document.querySelector('main nav'),
      createLink: !!Array.from(document.querySelectorAll('main a')).find((a) => /New Settlement/.test(a.textContent)),
      detailsLinks: Array.from(document.querySelectorAll('main a')).filter((a) =>
        /\/financial\/settlements\/[0-9a-fA-F-]{10,}$/.test(a.getAttribute('href') || '')).length,
      h1: document.querySelector('main h1')?.textContent.trim() ?? null,
      subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.trim() ?? null,
      rowText: Array.from(document.querySelectorAll('main ul > li')).slice(0, 3).map((li) =>
        li.innerText.replace(/\s+/g, ' ').slice(0, 120)),
      bodyScrollLocked: document.body.style.overflow,
    };
  });
}

export function log(tag, m) {
  console.log(`${tag} | ${m.innerWidth}px | pageOverflow=${m.pageOverflow} | offenders=${m.offenderCount} | h1=${m.h1} | sub=${JSON.stringify(m.subtitle)} | create=${m.createLink} | details=${m.detailsLinks} | pager=${m.pagerExists} | locked=${JSON.stringify(m.bodyScrollLocked)}`);
  for (const o of m.offenders.slice(0, 4)) console.log(`    OFF ${o.tag} rightOver=${o.rightOver} selfOver=${o.selfOver} ovx=${o.overflowX} "${o.text}"`);
  for (const mm of m.moneyCells) console.log(`    MONEY-OUT "${mm.t}" right=${mm.right}`);
}
