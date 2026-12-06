// Dev-Charges-specific in-page probes (list / details dialog / add+edit / BMR tab).
export function dcListFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const out = { vw, vh, scrollH: document.documentElement.scrollHeight, url: location.pathname + location.search };
  out.h1 = (document.querySelector('main h1') || {}).textContent || null;
  const main = document.querySelector('main');
  out.subtitle = (() => { const h1 = document.querySelector('main h1'); if (!h1) return null; const p = h1.parentElement ? [...h1.parentElement.querySelectorAll('p')].map(T).filter(Boolean) : []; return p.slice(0, 3); })();
  out.searchBox = (() => { const sb = document.querySelector('main form[role="search"] input'); return sb ? { rect: rectOf(sb), placeholder: sb.getAttribute('placeholder'), value: sb.value } : null; })();
  out.chips = [...document.querySelectorAll('main a')].filter((a) => /^(All|Active|Cancelled|Paid|Partially paid|Unpaid)$/.test(a.textContent.trim())).map((a) => ({ label: a.textContent.trim(), href: a.getAttribute('href'), rect: rectOf(a) }));
  out.statusChips = out.chips.filter((c) => /^(All|Active|Cancelled)$/.test(c.label));
  out.payChips = out.chips.filter((c) => /^(All|Paid|Partially paid|Unpaid)$/.test(c.label));
  out.payGroupVisible = (() => {
    const groups = [...document.querySelectorAll('main div.flex.gap-1.rounded-md')];
    const pay = groups.find((g) => /Partially paid/.test(g.textContent || ''));
    return pay ? vis(pay) : false;
  })();
  out.desktopTable = (() => { const t = document.querySelector('main table'); if (!t) return { present: false }; const r = t.getBoundingClientRect(); return { present: true, visible: vis(t), rect: rectOf(t), cols: t.querySelectorAll('thead th').length, rows: t.querySelectorAll('tbody tr').length }; })();
  out.cards = document.querySelectorAll('main ul li').length;
  out.cardSample = (() => {
    const li = document.querySelector('main ul li');
    if (!li) return null;
    return { text: T(li).slice(0, 240), rect: rectOf(li), btns: [...li.querySelectorAll('button')].map((b) => T(b)).slice(0, 4) };
  })();
  out.bmrLinks = (() => {
    const links = main ? [...main.querySelectorAll('a')].filter((a) => /^\/bmrs\//.test(a.getAttribute('href') || '')) : [];
    return { count: links.length, visible: links.filter(vis).length, first: links[0] ? { href: links[0].getAttribute('href'), rect: rectOf(links[0]) } : null };
  })();
  out.emptyState = /No matching development charges|No .*development charges|Development charges appear here/i.test(main ? main.innerText : '');
  out.emptyText = out.emptyState ? T(main).slice(0, 300) : null;
  out.paginationText = (() => { const nav = document.querySelector('main nav'); return nav ? { text: nav.innerText.replace(/\s+/g, ' ').trim().slice(0, 100), rect: rectOf(nav), visible: vis(nav) } : null; })();
  out.filterBar = (() => { const fb = document.querySelector('main div.flex.flex-wrap'); return fb ? { rect: rectOf(fb), scrollW: fb.scrollWidth, clientW: fb.clientWidth } : null; })();
  return out;
}

/** Details dialog facts + geometry (CenteredDialog max-w-lg). */
export function dcDialogFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const all = [...document.querySelectorAll('[role="dialog"]')];
  const want = /Development Charge Details/;
  const scoped = all.filter((d) => want.test((d.querySelector('h3') || {}).textContent || ''));
  const open = scoped.find((d) => d.getAttribute('data-state') === 'open' && !d.hasAttribute('inert'));
  const dlg = open || scoped[0] || null;
  const out = { vw, vh, open: !!dlg, count: all.length, allDialogs: all.map((d) => ({ state: d.getAttribute('data-state'), inert: d.hasAttribute('inert'), title: ((d.querySelector('h3') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 70) })) };
  if (!dlg) { out.bodyOverflow = document.body.style.overflow; return out; }
  const panel = dlg.querySelector('.sheet-panel') || dlg.firstElementChild;
  out.state = dlg.getAttribute('data-state');
  out.title = T(panel ? panel.querySelector('h3') : null);
  out.overlayRect = R(dlg);
  out.panelRect = panel ? R(panel) : null;
  out.panel = panel ? { scrollH: panel.scrollHeight, clientH: panel.clientHeight, scrollW: panel.scrollWidth, clientW: panel.clientWidth, overflowX: getComputedStyle(panel).overflowX, overflowY: getComputedStyle(panel).overflowY, maxWidth: getComputedStyle(panel).maxWidth } : null;
  const body = panel ? panel.querySelector('.overflow-y-auto') : null;
  out.bodyBox = body ? { rect: R(body), scrollH: body.scrollHeight, clientH: body.clientHeight, scrollTop: Math.round(body.scrollTop), overflowY: getComputedStyle(body).overflowY } : null;
  out.pills = panel ? [...panel.querySelectorAll('span, div')].map(T).filter((t) => t && /^(Active|Cancelled|Paid|Unpaid|Partially paid)$/.test(t)).slice(0, 6) : [];
  out.summaryLabels = panel ? [...panel.querySelectorAll('p')].map(T).filter((t) => t && /^(Amount|Paid|Outstanding)$/.test(t)).slice(0, 6) : [];
  out.kvRows = panel ? [...panel.querySelectorAll('div')].filter((d) => d.children.length >= 2).map(T).filter((t) => t && /BMR|Customer|Project|Property|Charge|Recorded|Last updated/.test(t)).slice(0, 10) : [];
  out.paymentHistory = panel ? { empty: /No payments allocated/.test(panel.innerText), items: panel.querySelectorAll('ul li').length, text: T(panel).slice(0, 500) } : null;
  out.buttons = panel ? [...panel.querySelectorAll('button')].map((el) => ({ text: T(el).slice(0, 30), rect: R(el), inView: el.getBoundingClientRect().bottom <= vh + 1 && el.getBoundingClientRect().top >= -1 })) : [];
  out.links = panel ? [...panel.querySelectorAll('a')].map((el) => ({ text: T(el).slice(0, 40), href: el.getAttribute('href'), rect: R(el), inView: el.getBoundingClientRect().bottom <= vh + 1 && el.getBoundingClientRect().top >= -1 })) : [];
  out.closeBtn = (() => {
    const b = panel ? panel.querySelector('button[aria-label="Close"]') : null;
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { rect: R(b), inViewH: r.left >= -1 && r.right <= vw + 1, inViewV: r.top >= -1 && r.bottom <= vh + 1 };
  })();
  out.footer = panel ? (panel.querySelector('.border-t') ? T(panel.querySelector('.border-t')).slice(0, 60) : null) : null;
  out.overflowX = panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : 0;
  out.inViewportH = panel ? (() => { const r = panel.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })() : false;
  out.panelOutsideV = panel ? (() => { const r = panel.getBoundingClientRect(); return r.top < -1 || r.bottom > vh + 1; })() : false;
  out.bodyOverflow = document.body.style.overflow;
  out.loading = panel ? /Loading development charge/.test(panel.innerText) : false;
  out.error = panel ? /Could not load details/.test(panel.innerText) : false;
  out.focusTag = document.activeElement ? document.activeElement.tagName + ':' + (T(document.activeElement) || '').slice(0, 24) : null;
  const scrollers = panel ? [...panel.querySelectorAll('*')].filter((el) => { const s = getComputedStyle(el); return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1; }).map((el) => ({ cls: String(el.className).slice(0, 60), scrollH: el.scrollHeight, clientH: el.clientHeight })) : [];
  out.scrollers = scrollers.slice(0, 5);
  return out;
}

/** Generic small-dialog facts for Add/Edit (CenteredDialog max-w-md with footer). */
export function dcFormDialogFactsFn(titleRe) {
  const vw = innerWidth, vh = innerHeight;
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const re = new RegExp(titleRe);
  const all = [...document.querySelectorAll('[role="dialog"]')];
  const scoped = all.filter((d) => re.test((d.querySelector('h3') || {}).textContent || ''));
  const open = scoped.find((d) => d.getAttribute('data-state') === 'open' && !d.hasAttribute('inert'));
  const dlg = open || scoped[0] || null;
  const out = { vw, vh, open: !!dlg, count: all.length, titles: all.map((d) => ((d.querySelector('h3') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50)) };
  if (!dlg) { out.bodyOverflow = document.body.style.overflow; return out; }
  const panel = dlg.querySelector('.sheet-panel') || dlg.firstElementChild;
  out.state = dlg.getAttribute('data-state');
  out.title = T(panel ? panel.querySelector('h3') : null);
  out.panelRect = panel ? R(panel) : null;
  out.inViewportH = panel ? (() => { const r = panel.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })() : false;
  out.panelOutsideV = panel ? (() => { const r = panel.getBoundingClientRect(); return r.top < -1 || r.bottom > vh + 1; })() : false;
  out.overflowX = panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : 0;
  const body = panel ? panel.querySelector('.overflow-y-auto') : null;
  out.bodyBox = body ? { rect: R(body), scrollH: body.scrollHeight, clientH: body.clientHeight, scrollTop: Math.round(body.scrollTop) } : null;
  const footer = panel ? [...panel.querySelectorAll('div')].find((d) => d.className && /border-t/.test(String(d.className)) && /Cancel/.test(d.textContent || '')) : null;
  out.footerBtns = panel ? [...panel.querySelectorAll('button')].map((el) => ({ text: T(el).slice(0, 24), rect: R(el), inView: el.getBoundingClientRect().bottom <= vh + 1 && el.getBoundingClientRect().top >= -1 })) : [];
  out.inputs = panel ? [...panel.querySelectorAll('input')].map((el) => ({ name: el.getAttribute('name'), type: el.getAttribute('type'), rect: R(el), inView: el.getBoundingClientRect().bottom <= vh + 1 && el.getBoundingClientRect().top >= -1 })) : [];
  out.closeBtn = (() => {
    const b = panel ? panel.querySelector('button[aria-label="Close"]') : null;
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { rect: R(b), inViewH: r.left >= -1 && r.right <= vw + 1, inViewV: r.top >= -1 && r.bottom <= vh + 1 };
  })();
  out.bodyOverflow = document.body.style.overflow;
  return out;
}

/** BMR dev-charges tab facts (table rows, add/edit entry points). */
export function dcBmrTabFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const main = document.querySelector('main');
  const out = { vw, vh, url: location.pathname + location.search };
  out.h1 = (document.querySelector('main h1') || {}).textContent || null;
  out.activeTab = (() => { const t = document.querySelector('[aria-current="page"], [data-active="true"]'); return t ? T(t).slice(0, 30) : null; })();
  const tables = main ? [...main.querySelectorAll('table')] : [];
  // The dev-charges card table is the one whose header mentions Label/Due
  const dev = tables.map((t) => ({ head: T(t.querySelector('thead')).slice(0, 80), rows: t.querySelectorAll('tbody tr').length, rect: rectOf(t), visible: vis(t) }));
  out.tables = dev.slice(0, 4);
  out.devTable = dev.find((d) => /Label/.test(d.head)) || null;
  out.emptyState = /No development charges/i.test(main ? main.innerText : '');
  out.addBtn = (() => {
    const b = main ? [...main.querySelectorAll('button')].find((x) => /Add.*[Cc]harge|Add Development/i.test(x.textContent || '')) : null;
    return b ? { text: T(b).slice(0, 40), rect: rectOf(b), visible: vis(b) } : null;
  })();
  out.editBtns = main ? [...main.querySelectorAll('button')].filter((x) => /^(Edit)$/.test((x.textContent || '').trim())).length : 0;
  out.tabsOverflow = (() => {
    const nav = document.querySelector('nav, [role="tablist"], ul.flex');
    if (!nav) return null;
    return { scrollW: nav.scrollWidth, clientW: nav.clientWidth };
  })();
  return out;
}
