// In-page measurement function, executed inside the emulated mobile browser.
// `page.evaluate(measureFn, { vw, vh })`
export function measureFn(o) {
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
    // 1.5px floor: sr-only clip elements are 1x1 and must not trip overflow checks.
    return r.width > 1.5 && r.height > 1.5;
  };
  const txt = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const out = {
    docOverflow: Math.max(0, de.scrollWidth - de.clientWidth),
    siteOverflow: [], offscreenControls: [], clippedText: [], clippedControls: [],
    scrolledContainers: [], fixedSticky: [], smallTargets: [], h1UnderHeader: false,
    vv: window.visualViewport ? {
      w: Math.round(window.visualViewport.width),
      h: Math.round(window.visualViewport.height),
      offsetTop: Math.round(window.visualViewport.offsetTop),
      scale: window.visualViewport.scale
    } : null
  };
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
      out.offscreenControls.push({
        tag: el.tagName,
        label: (el.getAttribute('aria-label') || txt(el) || '').slice(0, 40),
        left: Math.round(r.left), right: Math.round(r.right),
        clippedByAncestor: !!clipAncestor(el)
      });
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
  for (const el of document.querySelectorAll('main button, main a')) {
    if (!vis(el)) continue;
    const s = getComputedStyle(el);
    if (s.overflowX === 'hidden' && el.scrollWidth > el.clientWidth + 1) {
      out.clippedControls.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), scrollW: el.scrollWidth, clientW: el.clientWidth, text: txt(el) });
      if (out.clippedControls.length >= 6) break;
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
      out.fixedSticky.push({ tag: el.tagName, pos: s.position, cls: String(el.className).slice(0, 60), top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), w: Math.round(r.width), z: s.zIndex });
      if (out.fixedSticky.length >= 8) break;
    }
  }
  for (const el of document.querySelectorAll('main a, main button')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 32 && r.width > 2) {
      out.smallTargets.push({ tag: el.tagName, text: txt(el).slice(0, 24), h: Math.round(r.height), w: Math.round(r.width) });
      if (out.smallTargets.length >= 6) break;
    }
  }
  const hdr = document.querySelector('header');
  const h1 = document.querySelector('main h1');
  if (hdr && h1) {
    const hr = hdr.getBoundingClientRect();
    const r1 = h1.getBoundingClientRect();
    // Only meaningful at the top of the page: once the user has scrolled, the
    // sticky header legitimately overlaps document content (false positive).
    out.h1UnderHeader = (window.scrollY || 0) < 8 && r1.top < hr.bottom - 1;
  }
  return out;
}

// Computed-style evidence for one element (used only for confirmed failures).
export function cssEvidenceFn(sel) {
  const el = document.querySelector(sel);
  if (!el) return { found: false, sel };
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const anc = [];
  let p = el.parentElement;
  let depth = 0;
  while (p && depth < 6) {
    const ps = getComputedStyle(p);
    const pr = p.getBoundingClientRect();
    anc.push({
      tag: p.tagName, cls: String(p.className).slice(0, 80),
      rect: { l: Math.round(pr.left), t: Math.round(pr.top), r: Math.round(pr.right), b: Math.round(pr.bottom) },
      position: ps.position, overflow: ps.overflow, overflowX: ps.overflowX, overflowY: ps.overflowY,
      zIndex: ps.zIndex, transform: ps.transform, maxHeight: ps.maxHeight, display: ps.display
    });
    p = p.parentElement; depth++;
  }
  return {
    found: true, sel,
    rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) },
    viewport: { w: window.innerWidth, h: window.innerHeight },
    css: {
      position: s.position, display: s.display, visibility: s.visibility, opacity: s.opacity,
      zIndex: s.zIndex, overflow: s.overflow, overflowX: s.overflowX, overflowY: s.overflowY,
      width: s.width, height: s.height, maxWidth: s.maxWidth, maxHeight: s.maxHeight,
      minWidth: s.minWidth, minHeight: s.minHeight, transform: s.transform, inset: s.inset
    },
    scroll: { scrollW: el.scrollWidth, clientW: el.clientWidth, scrollH: el.scrollHeight, clientH: el.clientHeight },
    ancestors: anc
  };
}
