import { login, withPage, gotoTrash, open } from './lib.mjs';
const browser = await open();
const cookies = await login(browser);
const r = await withPage(browser, cookies, 390, 844, async (page) => {
  await gotoTrash(page);
  return page.evaluate(() => {
    const ul = document.querySelector('main ul');
    const path = [];
    let n = ul;
    while (n && n.tagName !== 'BODY') { path.unshift(n.tagName.toLowerCase() + '.' + String(n.className || '').split(' ').slice(0, 3).join('.')); n = n.parentElement; }
    const li = ul?.querySelector('li');
    const kb = li?.querySelector('button[aria-label="Actions"]');
    const kbPath = [];
    let m = kb;
    while (m && m !== li) { kbPath.unshift(m.tagName.toLowerCase() + '.' + String(m.className || '').split(' ').slice(0, 3).join('.')); m = m.parentElement; }
    return {
      mainChildren: [...document.querySelector('main').children].map((c) => c.tagName.toLowerCase() + '.' + String(c.className).split(' ').slice(0, 3).join('.')),
      ulPath: path,
      kbPath,
      ulClass: ul?.className,
      liClass: li?.className,
      liCount: document.querySelectorAll('main ul > li').length,
    };
  });
});
console.log(JSON.stringify(r, null, 1));
await browser.close();