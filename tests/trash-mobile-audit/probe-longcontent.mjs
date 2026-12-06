// D2/D3 card-level long-content probe (DOM instrumentation, restored after).
import { login, withPage, gotoTrash, open, OUT, SHOTS, fs, path, CARDS } from './lib.mjs';

const browser = await open();
const cookies = await login(browser);
const out = {};
const TOKEN = 'X'.repeat(80);

for (const w of [320, 390, 440]) {
  const h = w === 320 ? 568 : 844;
  out[w] = await withPage(browser, cookies, w, h, async (page) => {
    await gotoTrash(page);
    const r = await page.evaluate(([token, cardSel]) => {
      const card = document.querySelector(cardSel);
      if (!card) return { ok: false, why: 'no card' };
      const idP = card.querySelector('p.break-words.font-medium, div.min-w-0 p');
      const actorDd = [...card.querySelectorAll('dd')].find((d) => true);
      const timeDds = [...card.querySelectorAll('dd')];
      const targets = [];
      if (idP) targets.push(['identifier', idP]);
      timeDds.forEach((d, i) => targets.push([`dd${i}`, d]));
      const orig = targets.map(([, el]) => el.textContent);
      const results = {};
      for (let i = 0; i < targets.length; i++) {
        const [name, el] = targets[i];
        el.textContent = token;
        void document.body.offsetHeight;
        const doc = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        let mi = 0;
        let sel = '';
        for (const n of card.querySelectorAll('*')) {
          const o = n.scrollWidth - n.clientWidth;
          if (o > mi) { mi = o; sel = `${n.tagName}.${String(n.className).slice(0, 60)}`; }
        }
        const rect = el.getBoundingClientRect();
        results[name] = {
          doc,
          inner: mi,
          sel,
          right: Math.round(rect.right),
          contained: rect.right <= window.innerWidth + 1 && rect.left >= -1,
        };
        el.textContent = orig[i];
      }
      void document.body.offsetHeight;
      results.finalDoc = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
      results.nTargets = targets.length;
      return { ok: true, results, cardText: (card.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200) };
    }, [TOKEN, CARDS]);
    if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'cards-320.png'), fullPage: true });
    return r;
  });
  console.log(`longcontent ${w}:`, JSON.stringify(out[w], null, 1));
}

// Empty state (q filter) sanity at all widths is covered by probe-dialogs.

fs.writeFileSync(path.join(OUT, 'longcontent.json'), JSON.stringify(out, null, 1));
await browser.close();