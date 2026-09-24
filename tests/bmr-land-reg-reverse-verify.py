"""
Bidirectional BMR <-> Land Registration navigation verification.

Reuses the CDP harness from tests/settlement-runtime-verify.py. Opens a real
(headless) Chrome, logs in as ADMIN, then:

  1. /land-registration -> DEMO-DEED-2025-0003 detail: capture the canonical
     registration id and its related BMR id (the forward direction).
  2. /bmrs/<bmrId>?tab=land-registration: the BMR-side reverse view MUST show
     DEMO-DEED-2025-0003 with purchaser/seller/plot size, a View Registration
     link back to the canonical detail page and a View Deed download link.
  3. Cross-owner isolation: no OTHER deed number appears on that BMR tab.
  4. Empty state: at least one seeded BMR without a registration renders the
     "No land registration yet" empty state and exposes no registration links.
  5. Collect console errors.

Usage: python tests/bmr-land-reg-reverse-verify.py
"""

import importlib.util
import json
import time

spec = importlib.util.spec_from_file_location("harness", "tests/settlement-runtime-verify.py")
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

DEED = "DEMO-DEED-2025-0003"
OTHER_DEEDS = ["DEMO-DEED-2025-0001", "DEMO-DEED-2025-0002"]
PURCHASER = "Shirin Sultana"
SELLER = "DEMO Land Development Ltd."
UNIT = "Katha"


def body(cdp):
    return h.js(cdp, "document.body ? document.body.innerText : ''")


def anchors(cdp, href_prefix):
    expr = (
        "[...document.querySelectorAll('a')]"
        ".filter(function(x){var hr=x.getAttribute('href')||'';return hr.indexOf(%s)===0;})"
        ".map(function(x){return {text:x.textContent.trim().replace(/\\s+/g,' '), href:x.getAttribute('href')};})"
        % json.dumps(href_prefix)
    )
    return h.js(cdp, "JSON.stringify(" + expr + ")") or "[]"


def related_bmr(cdp):
    """Resolve the BMR link of the deed detail page's "Related BMR" card.

    The document carries BMR links in earlier DOM regions (the notification
    panel), so the global first a[href^="/bmrs/"] anchor is NOT the
    relationship. Contract (app/(app)/land-registration/[id]/page.tsx +
    components/ui/card.tsx): the CardHeader renders an <h2> whose text is
    exactly "Related BMR"; its nearest ancestor container that holds a
    /bmrs/ anchor is the card itself, and that link is the relationship.
    """
    expr = (
        "JSON.stringify((function(){"
        "var heads=[...document.querySelectorAll('h2')].filter(function(x){"
        "return (x.textContent||'').trim()==='Related BMR'"
        "&&x.getClientRects().length>0;});"
        "if(!heads.length) return {found:false, reason:'no visible Related BMR heading'};"
        "var node=heads[0];"
        "while(node&&!node.querySelector('a[href^=\"/bmrs/\"]')) node=node.parentElement;"
        "if(!node) return {found:false, reason:'Related BMR card holds no BMR link'};"
        "var links=[...node.querySelectorAll('a[href^=\"/bmrs/\"]')];"
        "var a=links[0];"
        "return {found:true, headings:heads.length, links:links.length,"
        " href:a.getAttribute('href'),"
        " text:(a.textContent||'').trim().replace(/\\s+/g,' ')};"
        "})())"
    )
    raw = h.js(cdp, expr)
    return json.loads(raw) if raw else {"found": False, "reason": "no JS result"}


def main():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")
        h.login(cdp)

        # --- 1. forward direction: deed detail -> related BMR -------------
        h.navigate(cdp, h.APP_URL + "/land-registration")
        h.wait_for(cdp, f"document.body.innerText.includes({json.dumps(DEED)})")
        click = (
            "(function(){"
            "var a=[...document.querySelectorAll('a')].find(function(x){return x.textContent.trim()===%s;});"
            "if(!a) return false; a.click(); return true;})()" % json.dumps(DEED)
        )
        h.js(cdp, click)
        h.wait_for(cdp, f"document.body.innerText.includes({json.dumps(DEED)})", timeout=20)
        time.sleep(1.0)
        path = h.js(cdp, "window.location.pathname")
        h.record("deed detail reached", path.startswith("/land-registration/"), path)
        reg_id = path.rsplit("/", 1)[-1]

        related = related_bmr(cdp)
        h.record(
            "deed detail links to its BMR",
            bool(related.get("found")),
            json.dumps({k: v for k, v in related.items() if k != "found"}),
        )
        if not related.get("found"):
            raise Exception(f"Related BMR link not resolved: {json.dumps(related)}")
        bmr_id = related["href"].rsplit("/", 1)[-1]
        bmr_text = related["text"]
        h.record("BMR 220 is the related BMR", "220" in bmr_text, bmr_text)

        # --- 2. reverse direction: BMR tab -> registrations ---------------
        h.navigate(cdp, h.APP_URL + f"/bmrs/{bmr_id}?tab=land-registration")
        h.wait_for(cdp, f"document.body.innerText.includes({json.dumps(DEED)})", timeout=20)
        page = body(cdp)

        tabs_json = json.loads(
            h.js(
                cdp,
                "JSON.stringify([...document.querySelectorAll('a')]"
                ".filter(function(x){var hr=x.getAttribute('href')||'';"
                "return hr.indexOf('tab=land-registration')!==-1;})"
                ".map(function(x){return x.getAttribute('href');}))",
            )
            or "[]"
        )
        h.record(
            "Land Registration tab present",
            len(tabs_json) >= 1,
            json.dumps(tabs_json),
        )
        h.record(f"BMR shows {DEED}", DEED in page, "")
        h.record(f"purchaser {PURCHASER} shown", PURCHASER in page, "")
        h.record(f"seller {SELLER} shown", SELLER in page, "")
        h.record(f"plot size unit {UNIT} shown", UNIT in page, "")
        h.record("registration date shown", "Registered" in page, "")

        reg_links = json.loads(anchors(cdp, "/land-registration/"))
        h.record(
            "View Registration link targets canonical detail page",
            any(a["href"] == f"/land-registration/{reg_id}" for a in reg_links),
            json.dumps(reg_links),
        )
        deed_links = json.loads(anchors(cdp, "/api/land-registrations/documents/download"))
        h.record(
            "View Deed link targets the document download endpoint",
            any(a["href"] == f"/api/land-registrations/documents/download?id={reg_id}" for a in deed_links),
            json.dumps(deed_links),
        )

        # --- 3. cross-owner isolation --------------------------------------
        leaked = [d for d in OTHER_DEEDS if d in page]
        h.record("no other owner's registration exposed", not leaked, json.dumps(leaked))

        # --- 4. empty state for a BMR without a registration ---------------
        h.navigate(cdp, h.APP_URL + f"/bmrs/{bmr_id}")
        h.wait_for(cdp, "document.body.innerText.includes('Land Registration')", timeout=20)
        selector = json.loads(anchors(cdp, "/bmrs/"))
        other_bmr_ids = [a["href"].rsplit("/", 1)[-1] for a in selector if not a["href"].endswith(bmr_id)]
        empty_found = False
        for other_id in other_bmr_ids[:10]:
            h.navigate(cdp, h.APP_URL + f"/bmrs/{other_id}?tab=land-registration")
            h.wait_for(cdp, "document.body.innerText.length > 100", timeout=20)
            page2 = body(cdp)
            if "No land registration yet" in page2:
                empty_found = True
                leaked2 = [d for d in OTHER_DEEDS + [DEED] if d in page2]
                reg_links2 = json.loads(anchors(cdp, "/land-registration/"))
                h.record(
                    "BMR without registration renders empty state",
                    not leaked2 and not reg_links2,
                    f"bmr_id={other_id} leaked={json.dumps(leaked2)} links={json.dumps(reg_links2)}",
                )
                break
        if not empty_found:
            h.record("BMR without registration renders empty state", False, "no candidate found in selector")

        # --- 5. console errors ----------------------------------------------
        h.record("no console errors", len(cdp.console_errors) == 0, json.dumps(cdp.console_errors[:3]))

        failed = [r for r in h.results if not r[1]]
        print(f"\n{'ALL CHECKS PASSED' if not failed else 'FAILURES: ' + str(len(failed))}", flush=True)
        if failed:
            raise SystemExit(1)
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


if __name__ == "__main__":
    main()
