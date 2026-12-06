"""
Visual inspection of the Land Registration list + detail pages as ADMIN.

Reuses the CDP harness from tests/settlement-runtime-verify.py. Opens a real
(headless) Chrome, logs in as ADMIN, then:

  1. /land-registration list: screenshot + per-row link structure.
  2. Clicks through DEMO-DEED-2025-0001 / 0002 / 0003: screenshot + full
     visible text of each detail page.
  3. Verifies the View deed download URL returns the PDF.
  4. Collects console errors.

Usage: python tests/land-reg-ui-inspect.py [before|after]
"""
import base64
import importlib.util
import json
import os
import sys

spec = importlib.util.spec_from_file_location("harness", "tests/settlement-runtime-verify.py")
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

PHASE = sys.argv[1] if len(sys.argv) > 1 else "before"
SHOT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), f"land-reg-ui-{PHASE}")
DEEDS = ["DEMO-DEED-2025-0001", "DEMO-DEED-2025-0002", "DEMO-DEED-2025-0003"]


def shot(cdp, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    data = cdp.send("Page.captureScreenshot", {"format": "png"})
    path = os.path.join(SHOT_DIR, name)
    with open(path, "wb") as f:
        f.write(base64.b64decode(data["data"]))
    print(f"  [shot] {path}", flush=True)


def body(cdp):
    return h.js(cdp, "document.body ? document.body.innerText : ''")


def row_links(cdp, deed):
    """All anchors inside the table row that contains the given deed number."""
    expr = (
        "(function(){"
        "var a=[...document.querySelectorAll('a')].find(function(x){return x.textContent.trim()===%s;});"
        "if(!a) return null;"
        "var row=a.closest('tr');"
        "return row ? [...row.querySelectorAll('a')].map(function(x){"
        "return {text:x.textContent.trim().replace(/\\s+/g,' '), href:x.getAttribute('href')};}) : [];"
        "})()" % json.dumps(deed)
    )
    return h.js(cdp, expr)


def click_deed(cdp, deed):
    """Simulate a real user click on the deed-number link."""
    expr = (
        "(function(){"
        "var a=[...document.querySelectorAll('a')].find(function(x){return x.textContent.trim()===%s;});"
        "if(!a) return false; a.click(); return true;})()" % json.dumps(deed)
    )
    h.js(cdp, expr)
    h.wait_for(cdp, f"document.body.innerText.includes({json.dumps(deed)})", timeout=20)
    h.js(cdp, "undefined")  # let RSC payload settle
    import time
    time.sleep(1.0)


def main():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable"); cdp.send("Page.enable"); cdp.send("Log.enable")
        # login
        h.navigate(cdp, h.APP_URL + "/login")
        h.wait_for(cdp, "document.querySelector('#email') !== null")
        h.js(
            cdp,
            """
            document.querySelector('#email').value = 'admin@rems-dev.test';
            document.querySelector('#password').value = 'password123';
            document.querySelector('form').requestSubmit();
            """,
        )
        h.wait_for(cdp, "window.location.pathname === '/dashboard'", timeout=25)
        print("  logged in as ADMIN", flush=True)

        # --- list page ---------------------------------------------------
        h.navigate(cdp, h.APP_URL + "/land-registration")
        h.wait_for(cdp, "document.body.innerText.includes('DEMO-DEED-2025-0001')")
        shot(cdp, "list.png")
        print("\n== LIST PAGE VISIBLE TEXT ==\n" + body(cdp), flush=True)
        for d in DEEDS:
            print(f"\n-- row {d} links: {json.dumps(row_links(cdp, d), indent=1)}", flush=True)

        # --- detail pages -------------------------------------------------
        for d in DEEDS:
            h.navigate(cdp, h.APP_URL + "/land-registration")
            h.wait_for(cdp, f"document.body.innerText.includes({json.dumps(d)})")
            click_deed(cdp, d)
            print(f"\n== DETAIL {d} == path={h.js(cdp, 'window.location.pathname')}", flush=True)
            shot(cdp, f"detail-{d}.png")
            print(body(cdp), flush=True)
            # download check
            view = h.js(
                cdp,
                "(function(){var a=[...document.querySelectorAll('a')].find(function(x)"
                "{return x.getAttribute('href') && x.getAttribute('href').indexOf('/api/land-registrations/documents/download')===0;});"
                "return a ? a.getAttribute('href') : null;})()",
            )
            if view:
                status, ctype = h.js(
                    cdp,
                    "fetch(%s).then(function(r){return Promise.all([r.status, r.headers.get('content-type')]);})"
                    ".catch(function(e){return ['ERR:'+e.message, null];})" % json.dumps(view),
                )
                print(f"  view-deed href={view} status={status} ctype={ctype}", flush=True)

        print(f"\nconsole errors: {cdp.console_errors}", flush=True)
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


if __name__ == "__main__":
    main()
