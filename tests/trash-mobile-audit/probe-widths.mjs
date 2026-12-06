// Width sweep probe: representation, overflow, touch targets, filters.
import { login, withPage, gotoTrash, summarize, touch, open, OUT, SHOTS, fs, path } from './lib.mjs';

const WIDTHS = [320, 360, 375, 390, 393, 402, 428, 430, 440, 768, 1280];
const HEIGHTS = { 320: 568, 360: 640, 375: 667, 390: 844, 393: 852, 402: 812, 428: 926, 430: 932, 440: 896, 768: 1024, 1280: 800 };

const browser = await open();
const cookies = await login(browser);
const report = [];

for (const w of WIDTHS) {
  const h = HEIGHTS[w];
  const entry = await withPage(browser, cookies, w, h, async (page, cerrs, perrs) => {
    await gotoTrash(page);
    const sum = await summarize(page, w);
    const cardActions = await touch(page, 'ul > li button');
    const filters = await touch(page, 'form input, form button, form a');
    const typeTrigger = await touch(page, 'form button[aria-haspopup="listbox"]');
    const kebab = await touch(page, 'button[aria-label="Actions"]');
    const desktopBtns = await touch(page, '.hidden.items-center.gap-1 button');
    const rows = await touch(page, 'table tbody tr');
    if (w === 320 || w === 390 || w === 440 || w === 768 || w === 1280) {
      await page.screenshot({ path: path.join(SHOTS, `trash-${w}.png`), fullPage: true });
    }
    return {
      w, h, sum,
      cardActions, filters, typeTrigger, kebab, desktopBtns,
      tableRowCount: rows.length,
      tableRowH: rows.length ? rows[0].h : null,
      cerrs, perrs,
    };
  });
  report.push(entry);
  console.log(`--- ${w}x${h} ---`);
  console.log(JSON.stringify({
    rep: entry.sum.tableVisible ? 'table' : 'cards',
    cards: entry.sum.cardCount,
    tableW: entry.sum.tableW,
    wrapW: entry.sum.tableWrapW,
    tableScrollOverflow: entry.sum.tableScrollOverflow,
    docOverflow: entry.sum.docOverflow,
    innerOverflow: entry.sum.innerOverflow,
    overflowers: entry.sum.overflowers,
    cardH: entry.sum.cardH,
    docScrollH: entry.sum.docScrollH,
    innerH: entry.sum.innerH,
    kebab: entry.kebab,
    desktopBtns: entry.desktopBtns,
    filters: entry.filters,
    typeTrigger: entry.typeTrigger,
    errors: entry.cerrs.length + entry.perrs.length,
  }, null, 1));
}

fs.writeFileSync(path.join(OUT, 'widths.json'), JSON.stringify(report, null, 1));
await browser.close();