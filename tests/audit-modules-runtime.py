"""
Read-only production-readiness audit probe (seven modules).

Reuses the proven CDP harness from tests/settlement-runtime-verify.py and drives
two fresh sessions (ADMIN, then STAFF):

 1. ADMIN loads the seven module pages and records HTTP outcomes; calls the
    download API routes for the DEMO documents / deed and records exact status.
 2. STAFF verifies navigation differences and that admin-only pages redirect
    to /dashboard; loads settings/account/documents.
 3. Browser console errors are collected throughout.

The DEMO fixture ids (BMR document, customer document, land registration deed,
owning BMR) are resolved DYNAMICALLY from the live database via stable demo
identifiers (original filename / deed number), mirroring the approach used by
tests/land-reg-detail-verify.py and supabase/seed/demo_documents.ps1. This
keeps the probe deterministic across demo_seed.sql + demo_documents.ps1
reseeds, where every generated UUID changes. A missing DEMO fixture aborts
the probe with an explicit diagnostic - it never silently degrades into a
vacuous authorization pass.

NO mutations: downloads are plain GETs; nothing is submitted.
"""
import importlib.util
import io
import json
import os
import sys

import requests

spec = importlib.util.spec_from_file_location("harness", "tests/settlement-runtime-verify.py")
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

results = []


def record(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}", flush=True)


FAKE_UUID = "00000000-0000-0000-0000-000000000000"

# ---------------------------------------------------------------------------
# Dynamic DEMO fixture resolution
#
# Stale hard-coded UUIDs are gone. The current ids are read from the live
# database through PostgREST using STABLE demo identifiers (original filename
# for documents, deed_number for the land registration) - the same
# dynamic-resolution approach as supabase/seed/demo_documents.ps1 and
# tests/land-reg-detail-verify.py. Credentials come from the repository's
# existing local-Supabase mechanism: the git-ignored .env.local
# (SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_URL), or the environment.
# ---------------------------------------------------------------------------
ENV_FILE = ".env.local"


def _load_env():
    env = {}
    if os.path.exists(ENV_FILE):
        with open(ENV_FILE, "r", encoding="utf-8-sig") as fh:
            for line in fh:
                line = line.strip()
                if line and "=" in line and not line.startswith("#"):
                    k, v = line.split("=", 1)
                    env[k.strip()] = v.strip()
    return env


_ENV = _load_env()
_SUPA = (_ENV.get("NEXT_PUBLIC_SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
         or "http://localhost:54321").rstrip("/")
_SVC_KEY = _ENV.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
if not _SVC_KEY:
    sys.exit(
        "FATAL: SUPABASE_SERVICE_ROLE_KEY not found (set it in .env.local or the "
        "environment, see .env.example). Cannot resolve DEMO fixtures."
    )


def _rest(path, label):
    """One PostgREST query; aborts with a clear diagnostic on failure."""
    try:
        resp = requests.get(
            _SUPA + "/rest/v1/" + path,
            headers={"apikey": _SVC_KEY, "Authorization": f"Bearer {_SVC_KEY}"},
            timeout=20,
        )
    except Exception as e:
        sys.exit(f"FATAL: cannot reach Supabase REST at {_SUPA} while resolving {label}: {e}")
    if resp.status_code != 200:
        sys.exit(f"FATAL: PostgREST {resp.status_code} while resolving {label}: {resp.text[:300]}")
    return resp.json()


def resolve_demo_fixtures():
    """
    Resolve the current DEMO ids from stable identifiers. Exits with an
    explicit, per-fixture diagnostic if anything is missing - never returns
    None / empty ids, so a missing fixture can never become a false
    authorization pass.
    """
    missing = []
    fix = {}

    rows = _rest(
        "bmr_documents?select=id,bmr_id&original_filename=eq.DEMO-BMR-Agreement-A.pdf"
        "&is_current=is.true",
        "BMR document DEMO-BMR-Agreement-A.pdf (bmr_documents)",
    )
    if rows:
        fix["bmr_doc_id"] = rows[0]["id"]
        fix["bmr_id"] = rows[0]["bmr_id"]  # the BMR that owns the DEMO agreement doc
    else:
        missing.append(
            "BMR document 'DEMO-BMR-Agreement-A.pdf' (bmr_documents.original_filename)"
        )

    rows = _rest(
        "customer_documents?select=id&original_filename=eq.DEMO-Customer-01.pdf"
        "&is_current=is.true",
        "customer document DEMO-Customer-01.pdf (customer_documents)",
    )
    if rows:
        fix["cust_doc_id"] = rows[0]["id"]
    else:
        missing.append(
            "customer document 'DEMO-Customer-01.pdf' (customer_documents.original_filename)"
        )

    rows = _rest(
        "land_registrations?select=id&deed_number=eq.DEMO-DEED-2025-0001",
        "land registration deed DEMO-DEED-2025-0001 (land_registrations.deed_number)",
    )
    if rows:
        fix["deed_lr_id"] = rows[0]["id"]
    else:
        missing.append(
            "land registration 'DEMO-DEED-2025-0001' (land_registrations.deed_number)"
        )

    if missing:
        sys.exit(
            "FATAL: DEMO fixture(s) missing from the live database:\n  - "
            + "\n  - ".join(missing)
            + "\nRun the documented demo seed workflow first:\n"
            "  1. supabase/seed/demo_seed.sql\n"
            "  2. powershell -ExecutionPolicy Bypass -File supabase/seed/demo_documents.ps1"
        )

    print(
        "fixture: bmr_doc={bmr_doc_id} bmr={bmr_id} cust_doc={cust_doc_id} "
        "deed_lr={deed_lr_id}".format(**fix),
        flush=True,
    )
    return fix


FIXTURES = resolve_demo_fixtures()
DEMO_BMR_DOC_A = FIXTURES["bmr_doc_id"]   # DEMO-BMR-Agreement-A.pdf (bmr_documents.id)
DEMO_CUST_DOC = FIXTURES["cust_doc_id"]   # DEMO-Customer-01.pdf (customer_documents.id)
DEMO_DEED_LR = FIXTURES["deed_lr_id"]     # DEMO-DEED-2025-0001 (land_registrations.id)
DEMO_BMR_120 = FIXTURES["bmr_id"]         # BMR owning DEMO-BMR-Agreement-A.pdf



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


def api_fetch(cdp, url):
    expr = (
        "fetch(%s, {redirect: 'manual', headers: {'Accept': 'application/json'}})"
        ".then(function(r){ return Promise.all([r.status, r.headers.get('location')]); })"
        % json.dumps(url)
    )
    return h.js(cdp, expr)


def download_fetch(cdp, url):
    """
    Same-origin fetch that FOLLOWS the route's 307 to the signed storage URL
    (same pattern as tests/land-reg-detail-verify.py). fetch(redirect:'manual')
    returns Chrome's opaque-redirect status=0, so the redirect chain must be
    followed in-browser to observe the real outcome. Returns [status, ctype].
    """
    expr = (
        "fetch(%s)"
        ".then(function(r){ return Promise.all([r.status, r.headers.get('content-type')]); })"
        ".catch(function(e){ return ['ERR:' + e.message, null]; })"
        % json.dumps(url)
    )
    return h.js(cdp, expr)


def body(cdp):
    return h.js(cdp, "document.body ? document.body.innerText.slice(0, 2000) : ''")
def run_admin_phase():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable"); cdp.send("Page.enable"); cdp.send("Log.enable")
        login_as(cdp, "admin@rems-dev.test", "password123")
        record("admin: reached dashboard", True, h.js(cdp, "window.location.pathname"))

        for path in ["/documents", "/land-registration", "/ownership", "/audit-logs",
                     "/trash", "/settings", "/account"]:
            h.navigate(cdp, h.APP_URL + path)
            path_ok = h.js(cdp, "window.location.pathname") == path
            record(f"admin: {path}", path_ok, f"len={len(body(cdp))}")

        h.navigate(cdp, h.APP_URL + "/land-registration")
        record("admin: land-reg rows render",
               h.js(cdp, "document.body.innerText.includes('DEMO-DEED-2025-0001')"),
               "DEMO-DEED-2025-0001 in body")
        record("admin: land-reg View deed link present",
               h.js(cdp, "[...document.querySelectorAll('a')].some(function(a){return a.href.indexOf('/api/land-registrations/documents/download?id=') !== -1;})"))

        h.navigate(cdp, h.APP_URL + "/audit-logs")
        n1 = h.js(cdp, "document.querySelectorAll('tbody tr').length")
        record("admin: audit-logs has rows", n1 > 0, f"{n1} rows")

        h.navigate(cdp, h.APP_URL + "/trash")
        n2 = h.js(cdp, "document.querySelectorAll('tbody tr').length")
        record("admin: trash has rows", n2 > 0, f"{n2} rows")

        h.navigate(cdp, h.APP_URL + f"/bmrs/{DEMO_BMR_120}?tab=documents")
        record("admin: BMR120 documents tab shows DEMO file",
               h.js(cdp, "document.body.innerText.includes('DEMO-BMR-Agreement-A.pdf')"),
               "DEMO-BMR-Agreement-A.pdf in body")
        record("admin: BMR120 download links rendered",
               bool(h.js(cdp, "[...document.querySelectorAll('a')].filter(function(a){return a.href.indexOf('/api/documents/download?type=bmr&id=') !== -1;}).length")))

        st1, ctype1 = download_fetch(cdp, f"/api/documents/download?type=bmr&id={DEMO_BMR_DOC_A}")
        record("admin: BMR doc download opens",
               st1 == 200 and bool(ctype1 and "pdf" in ctype1),
               f"status={st1} content-type={ctype1}")

        st2, ctype2 = download_fetch(cdp, f"/api/documents/download?type=customer&id={DEMO_CUST_DOC}")
        record("admin: customer doc download opens",
               st2 == 200 and bool(ctype2 and "pdf" in ctype2),
               f"status={st2} content-type={ctype2}")

        st3, ctype3 = download_fetch(cdp, f"/api/land-registrations/documents/download?id={DEMO_DEED_LR}")
        record("admin: land-reg deed download opens",
               st3 == 200 and bool(ctype3 and "pdf" in ctype3),
               f"status={st3} content-type={ctype3}")

        st4, _ = api_fetch(cdp, f"/api/documents/download?type=bmr&id={FAKE_UUID}")
        record("admin: bogus doc id -> 404", st4 == 404, f"status={st4}")

        cdp.listen()
        record("admin: console clean", len(cdp.console_errors) == 0, "; ".join(cdp.console_errors[:2]))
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
        record("staff: reached dashboard", True, h.js(cdp, "window.location.pathname"))

        nav = h.js(cdp, "document.body.innerText")
        record("staff: nav hides Land Registration", "Land Registration" not in nav)
        record("staff: nav hides Audit Logs", "Audit Logs" not in nav)
        record("staff: nav hides Trash", "Trash" not in nav)
        record("staff: nav shows Documents", "Documents" in nav)
        record("staff: nav shows Settings", "Settings" in nav)

        for path, expect in [
            ("/documents", "/documents"),
            ("/settings", "/settings"),
            ("/account", "/account"),
            ("/land-registration", "/dashboard"),
            ("/audit-logs", "/dashboard"),
            ("/trash", "/dashboard"),
        ]:
            h.navigate(cdp, h.APP_URL + path)
            got = h.js(cdp, "window.location.pathname")
            record(f"staff: {path} -> {expect}", got == expect, f"landed={got}")

        # Denial proof against a KNOWN-EXISTING record: FIXTURES resolution
        # above guarantees DEMO_BMR_120 exists, and the ADMIN phase proved the
        # admin can open it (documents tab renders DEMO-BMR-Agreement-A.pdf).
        # STAFF must still get the app's not-found behavior (RLS-scoped).
        h.navigate(cdp, h.APP_URL + f"/bmrs/{DEMO_BMR_120}")
        record("staff: DEMO BMR detail 404s",
               h.js(cdp, "document.body.innerText.includes('404')"),
               f"path={h.js(cdp, 'window.location.pathname')}")

        # Same for the deed download: the resolved deed exists and ADMIN just
        # downloaded it in the admin phase; STAFF must receive 404.
        st, loc = api_fetch(cdp, f"/api/land-registrations/documents/download?id={DEMO_DEED_LR}")
        record("staff: land-reg deed download direct", st == 404, f"status={st} loc={loc}")

        cdp.listen()
        record("staff: console clean", len(cdp.console_errors) == 0, "; ".join(cdp.console_errors[:2]))
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


def main():
    print("== ADMIN PHASE ==", flush=True)
    run_admin_phase()
    print("== STAFF PHASE ==", flush=True)
    run_staff_phase()
    passed = sum(1 for _, ok, _ in results if ok)
    print(f"\n{passed}/{len(results)} checks passed", flush=True)
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()