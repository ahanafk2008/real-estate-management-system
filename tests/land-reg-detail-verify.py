"""
Runtime verification for the Land Registration detail page (/land-registration/[id]).

Reuses the proven CDP harness from tests/settlement-runtime-verify.py (same
pattern as tests/audit-modules-runtime.py) and drives an ADMIN session:

 1. /land-registration list: deed numbers link to /land-registration/<id>,
    BMR links stay /bmrs/<bmr_id>, View deed stays on the download API.
 2. Each DEMO deed detail page: correct legal fields render, BMR link opens
    the right BMR, View deed download returns the stored PDF.
 3. Fake id returns the not-found page.
 4. STAFF session cannot see the admin-only land registration data.
 5. Regression pass over /bmrs, /financial/payments, /customers, /properties
    plus browser console error collection throughout.

NO mutations: downloads are plain GETs; nothing is submitted.
"""
import importlib.util
import json
import sys

spec = importlib.util.spec_from_file_location("harness", "tests/settlement-runtime-verify.py")
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

results = []


def record(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}", flush=True)


DEEDS = [
    {"deed": "DEMO-DEED-2025-0001", "purchaser": "Rezaul Karim"},
    {"deed": "DEMO-DEED-2025-0002", "purchaser": "Farhana Rahman"},
    {"deed": "DEMO-DEED-2025-0003", "purchaser": "Shirin Sultana"},
]
SELLER = "DEMO Land Development Ltd."
FAKE_UUID = "00000000-0000-0000-0000-000000000000"


def login_as(cdp, email, password):
    h.navigate(cdp, h.APP_URL + "/login")
    h.wait_for(cdp, "document.querySelector('#email') !== null")
    h.js(
        cdp,
        f"""
        document.querySelector('#email').value = {json.dumps(email)};
        document.querySelector('#password').value = {json.dumps(password)};
        document.querySelector('form').requestSubmit();
    """,
    )
    h.wait_for(cdp, "window.location.pathname === '/dashboard'", timeout=25)


def body(cdp):
    return h.js(cdp, "document.body ? document.body.innerText : ''")


def api_fetch(cdp, url):
    expr = (
        "fetch(%s, {redirect: 'manual'})"
        ".then(function(r){ return Promise.all([r.status, r.headers.get('location')]); })"
        % json.dumps(url)
    )
    return h.js(cdp, expr)


def href_for_deed(cdp, deed):
    return h.js(
        cdp,
        "(function(){var a=[...document.querySelectorAll('a')].find(function(x)"
        "{return x.pathname.indexOf('/land-registration/')===0 && x.textContent.trim()===%s;});"
        "return a ? a.getAttribute('href') : null;})()" % json.dumps(deed),
    )


def run_admin_phase():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable"); cdp.send("Page.enable"); cdp.send("Log.enable")
        login_as(cdp, "admin@rems-dev.test", "password123")
        record("admin: reached dashboard", True, h.js(cdp, "window.location.pathname"))

        # --- list page links -------------------------------------------------
        h.navigate(cdp, h.APP_URL + "/land-registration")
        h.wait_for(cdp, "document.body.innerText.includes('DEMO-DEED-2025-0001')")
        deed_hrefs = {}
        for d in DEEDS:
            href = href_for_deed(cdp, d["deed"])
            deed_hrefs[d["deed"]] = href
            ok = bool(href) and href.startswith("/land-registration/") and len(href) == len("/land-registration/") + 36
            record(f"list: {d['deed']} links to /land-registration/<id>", ok, str(href))
        n_bmr = h.js(cdp, "[...document.querySelectorAll('a')].filter(function(a){return a.pathname.indexOf('/bmrs/')===0;}).length")
        record("list: BMR links still point to /bmrs/<id>", n_bmr >= 3, f"{n_bmr} links")
        n_dl = h.js(cdp, "[...document.querySelectorAll('a')].filter(function(a){return a.href.indexOf('/api/land-registrations/documents/download?id=')!==-1;}).length")
        record("list: View deed links on download endpoint", n_dl >= 3, f"{n_dl} links")

        # --- detail pages ----------------------------------------------------
        for d in DEEDS:
            deed = d["deed"]
            href = deed_hrefs[deed]
            if not href:
                record(f"detail: {deed} skipped (no href)", False, "missing list link")
                continue
            lr_id = href.rsplit("/", 1)[-1]
            h.navigate(cdp, h.APP_URL + href)
            h.wait_for(cdp, f"document.body.innerText.includes({json.dumps(deed)})")
            record(f"detail: {deed} url is /land-registration/<id>",
                   h.js(cdp, "window.location.pathname") == href, h.js(cdp, "window.location.pathname"))
            text = body(cdp)
            for label, ok in {
                "deed number": deed in text,
                "purchaser": d["purchaser"] in text,
                "seller": SELLER in text,
                "registered-by label": "Registered by" in text,
                "plot size label": "Plot size" in text,
                "registration date label": "Registration date" in text,
            }.items():
                record(f"detail: {deed} shows {label}", ok)
            bmr_href = h.js(
                cdp,
                "(function(){var a=document.querySelector('a[href^=\"/bmrs/\"]');"
                "return a ? a.getAttribute('href') : null;})()",
            )
            record(f"detail: {deed} BMR link present", bool(bmr_href) and bmr_href.startswith("/bmrs/"), str(bmr_href))
            view_href = h.js(
                cdp,
                f"(function(){{var a=[...document.querySelectorAll('a')].find(function(x)"
                f"{{return x.href.indexOf('/api/land-registrations/documents/download?id={lr_id}')!==-1;}});"
                f"return a ? a.getAttribute('href') : null;}})()",
            )
            record(f"detail: {deed} View deed uses download endpoint?id=<lr_id>", bool(view_href), str(view_href))

            # BMR link opens the associated BMR
            if bmr_href:
                h.navigate(cdp, h.APP_URL + bmr_href)
                h.wait_for(cdp, "document.readyState === 'complete'")
                on_bmr = h.js(cdp, "window.location.pathname") == bmr_href
                record(f"detail: {deed} BMR link opens {bmr_href}", on_bmr and "BMR" in body(cdp), h.js(cdp, "window.location.pathname"))
                h.navigate(cdp, h.APP_URL + href)
                h.wait_for(cdp, f"document.body.innerText.includes({json.dumps(deed)})")

            # View deed download: same-origin fetch follows the 307 to the
            # signed storage URL and should land on the stored PDF.
            status, ctype = h.js(
                cdp,
                "fetch(%s).then(function(r){ return Promise.all([r.status, r.headers.get('content-type')]); })"
                ".catch(function(e){ return ['ERR:' + e.message, null]; })"
                % json.dumps(view_href or f"/api/land-registrations/documents/download?id={lr_id}"),
            )
            record(f"download: {deed} deed PDF accessible", status == 200 and bool(ctype and "pdf" in ctype),
                   f"status={status} content-type={ctype}")

        # --- not found -------------------------------------------------------
        h.navigate(cdp, h.APP_URL + f"/land-registration/{FAKE_UUID}")
        h.wait_for(cdp, "document.readyState === 'complete'")
        text = body(cdp)
        record("not-found: fake id does not render a registration",
               "DEMO-DEED" not in text and ("404" in text or "not found" in text.lower()),
               f"path={h.js(cdp, 'window.location.pathname')}")

        # --- regression pass --------------------------------------------------
        for path in ["/bmrs", "/financial/payments", "/customers", "/properties", "/land-registration"]:
            h.navigate(cdp, h.APP_URL + path)
            ok = h.js(cdp, "window.location.pathname") == path and len(body(cdp)) > 200
            record(f"regression: {path} renders", ok and not h.body_has_rsc_error(cdp))

        record("console: no errors", len(cdp.console_errors) == 0, "; ".join(cdp.console_errors[:3]))
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


def run_staff_phase():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable"); cdp.send("Page.enable"); cdp.send("Log.enable")
        login_as(cdp, "staff@rems-dev.test", "password123")
        h.navigate(cdp, h.APP_URL + "/land-registration")
        h.wait_for(cdp, "document.readyState === 'complete'")
        text = body(cdp)
        record("staff: land-registration list does not render deed data",
               "DEMO-DEED-2025-0001" not in text and "Rezaul Karim" not in text,
               f"path={h.js(cdp, 'window.location.pathname')}")
        record("console: no errors (staff)", len(cdp.console_errors) == 0, "; ".join(cdp.console_errors[:3]))
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


def main():
    print("== ADMIN phase ==", flush=True)
    run_admin_phase()
    print("== STAFF phase ==", flush=True)
    run_staff_phase()
    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed", flush=True)
    if failed:
        for name, _, detail in failed:
            print(f"FAILED {name}: {detail}", flush=True)
        sys.exit(1)


if __name__ == "__main__":
    main()

