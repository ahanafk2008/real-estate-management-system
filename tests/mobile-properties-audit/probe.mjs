// Shared in-page probe functions for the Properties audit screens.

// Facts for a property DETAIL page (layout + control reachability).
export function detailFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const hit = (el) => {
    if (!vis(el)) return 'not-visible';
    const r = el.getBoundingClientRect();
    // Off-screen (needs scroll) is not an overlay problem — don't clamp the
    // test point into the viewport, that reports an unrelated element there.
    if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) return 'not-visible';
    const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
    const cy = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
    const top = document.elementFromPoint(cx, cy);
    if (!top) return 'none';
    return el === top || el.contains(top) || top.contains(el) ? 'self' : `${top.tagName}.${String(top.className).slice(0, 30)}`;
  };
  const byText = (re) => [...document.querySelectorAll('main a, main button')].find((el) => re.test(el.textContent.trim())) || null;
  const out = { vw, vh, scrollH: document.documentElement.scrollHeight, url: location.pathname };
  out.h1 = (document.querySelector('main h1') || {}).textContent || null;
  out.eyebrow = (() => { const p = document.querySelector('main p'); return p ? p.textContent.trim() : null; })();
  out.header = (() => { const h = document.querySelector('header'); return h ? rectOf(h) : null; })();
  out.h1Rect = (() => { const h = document.querySelector('main h1'); return h ? rectOf(h) : null; })();
  const back = byText(/Back/);
  out.back = back ? { rect: rectOf(back), hit: hit(back) } : null;
  const pdf = byText(/Generate PDF/);
  out.pdf = pdf ? { rect: rectOf(pdf), hit: hit(pdf) } : null;
  const edit = [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Edit');
  const rem = [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Remove');
  out.edit = edit ? { rect: rectOf(edit), hit: hit(edit) } : null;
  out.remove = rem ? { rect: rectOf(rem), hit: hit(rem) } : null;
  out.kvRows = [...document.querySelectorAll('main dl > div')].map((d) => {
    const dt = d.querySelector('dt'), dd = d.querySelector('dd');
    const r = d.getBoundingClientRect();
    return { label: (dt || {}).textContent, value: (dd || {}).textContent,
      rect: { l: Math.round(r.left), r: Math.round(r.right) },
      ddScrollW: dd ? dd.scrollWidth : null, ddClientW: dd ? dd.clientWidth : null };
  });
  // Card-level section text: h2 lives in CardHeader > div.min-w-0, so climb to
  // the Card (header-inner -> header -> Card) to include the body/EmptyState.
  const sectionText = (re) => {
    const h = [...document.querySelectorAll('main h2')].find((x) => re.test(x.textContent));
    if (!h) return null;
    const card = h.parentElement && h.parentElement.parentElement && h.parentElement.parentElement.parentElement;
    return (card || h).innerText.replace(/\s+/g, ' ').trim().slice(0, 300);
  };
  out.currentBmrText = sectionText(/Current BMR/i);
  out.historyText = sectionText(/Ownership History/i);
  out.activityText = sectionText(/^Activity$/i);
  return out;
}

// Geometry + operability of an OPEN sheet/dialog (panel, footer buttons, scroll area).
export function dialogFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const overlay = document.querySelector('.sheet-overlay[data-state="open"]');
  if (!overlay) return { open: false };
  const panel = overlay.querySelector('.sheet-panel');
  const pr = panel ? panel.getBoundingClientRect() : null;
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const hit = (el) => {
    if (!el) return 'missing';
    const r = el.getBoundingClientRect();
    const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
    const cy = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
    const top = document.elementFromPoint(cx, cy);
    if (!top) return 'none';
    return el === top || el.contains(top) || top.contains(el) ? 'self' : `${top.tagName}.${String(top.className).slice(0, 30)}`;
  };
  const ps = panel ? getComputedStyle(panel) : null;
  const body = panel ? panel.querySelector('.overflow-y-auto') : null;
  const buttons = panel ? [...panel.querySelectorAll('button')].map((b) => ({ text: b.textContent.trim().slice(0, 20), aria: b.getAttribute('aria-label'), disabled: b.disabled, rect: rectOf(b), hit: hit(b) })) : [];
  return {
    open: true,
    title: panel ? (panel.querySelector('h3') || {}).textContent || null : null,
    panel: pr ? { ...rectOf(panel), fullyInViewport: pr.top >= -1 && pr.left >= -1 && pr.right <= vw + 1 && pr.bottom <= vh + 1 } : null,
    panelCss: ps ? { maxHeight: ps.maxHeight, overflow: ps.overflow, position: ps.position } : null,
    bodyScroll: body ? { scrollH: body.scrollHeight, clientH: body.clientHeight, scrollable: body.scrollHeight > body.clientHeight + 1, rect: rectOf(body) } : null,
    buttons,
    inViewportButtons: buttons.filter((b) => b.rect.b <= vh + 1 && b.rect.t >= -1).length,
    footerButtons: buttons.filter((b) => /Save|Cancel|Continue|Back$|Back\b/.test(b.text) || b.aria === 'Close').map((b) => ({ text: b.text || b.aria, hit: b.hit, rect: b.rect })),
  };
}

// Meridian dropdown (create form) facts: trigger + open listbox inside viewport.
export function dropdownFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => { const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0.5 && r.height > 0.5; };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const listboxes = [...document.querySelectorAll('[role="listbox"]')].filter(vis).map((lb) => {
    const r = lb.getBoundingClientRect();
    const opts = [...lb.querySelectorAll('[role="option"]')].map((o) => ({ text: o.textContent.trim().slice(0, 30), rect: rectOf(o) }));
    return { rect: rectOf(lb), scrollH: lb.scrollHeight, clientH: lb.clientHeight, scrollable: lb.scrollHeight > lb.clientHeight + 1, optionCount: opts.length, firstOpt: opts[0] || null, lastOpt: opts[opts.length - 1] || null,
      inViewport: r.top >= -1 && r.bottom <= vh + 1 && r.left >= -1 && r.right <= vw + 1 };
  });
  const triggers = [...document.querySelectorAll('button[aria-haspopup="listbox"], button[aria-expanded]')].filter(vis).map((b) => ({ text: b.textContent.trim().slice(0, 30), expanded: b.getAttribute('aria-expanded'), rect: rectOf(b) }));
  return { listboxes, triggers, vw, vh };
}
