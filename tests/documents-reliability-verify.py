"""
Repeatable regression test for documents reliability (runtime, scratch fixtures only).

Covers the three reliability fixes:

  1. Dead-code removal: no live source reference to the removed
     documentRemoveAction / document.service remove() path remains.
     (Static check over app/, components/, lib/ - stale .kilo worktrees are
     not live code and are excluded.)

  2. Upload orphan cleanup: a Storage upload that succeeds while the document
     metadata write fails must best-effort remove the exact object created by
     that request, so no orphan remains. Exercised against the live routes:
        - customer upload (invalid documentType -> service validation failure)
        - BMR upload        (invalid documentType -> service validation failure)
        - land-reg upload   (unknown registrationId -> clean NotFoundError)
     The original failure must still surface (500, app-level message) and the
     bucket must be empty under the request's prefix afterwards.

  3. Download missing-object handling: metadata exists + Storage object
     missing -> 404 "Document file not found" (previously a misleading 500
     "Unable to access file"), while unknown ids keep 404 and the DEMO BMR /
     customer / land-registration deed downloads keep working for ADMIN and
     STAFF denial stays 404.

Scratch rows/objects are self-cleaning (finally block). DEMO rows and DEMO
Storage objects are never modified - the scratch metadata row uses
is_current=false (outside the current-version unique index) and is deleted
afterwards; the missing-object key is a throwaway path that never exists.

Repeatable against the canonical local demo environment (Next.js on
http://localhost:3000, Supabase gateway from NEXT_PUBLIC_SUPABASE_URL in
.env.local, canonical :54999). Prints per-check PASS/FAIL lines plus a final
PASS/FAIL summary and exits 0 only when every check passes, non-zero
otherwise. Fails loudly (FATAL) when required fixtures or prerequisites are
missing. Prerequisite for the download phase: DEMO document/deed fixtures
from supabase/seed/demo_seed.sql + demo_documents.ps1.

Reuses the proven CDP harness from tests/settlement-runtime-verify.py
(local dev server + local Supabase, credentials from .env.local).
"""
import importlib.util
import io
import json
import os
import sys
import uuid

import requests

# NOTE: settlement-runtime-verify.py re-wraps sys.stdout (utf-8) when loaded
# below, so this module must not create its own TextIOWrapper over the same
# buffer - the old wrapper closing on GC would break subsequent prints.

spec = importlib.util.spec_from_file_location(
    "harness", os.path.join(os.path.dirname(__file__), "settlement-runtime-verify.py"))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

results = []


def record(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}", flush=True)


FAKE_UUID = "00000000-0000-0000-0000-000000000000"
# 1x1 transparent PNG (~70 bytes) - a real, allowed upload payload.
PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGA"
    "hKmMIQAAAABJRU5ErkJggg=="
)

# ---------------------------------------------------------------------------
# Service-role REST helpers (same .env.local mechanism as audit-modules-runtime)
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
# API host port from supabase/config.toml [api] (the CLI default 54321 is
# WinNAT-reserved on this machine); derived from the same .env.local entry the
# Next.js app uses instead of hard-coding a port.
_SUPA = (_ENV.get("NEXT_PUBLIC_SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
         or "http://127.0.0.1:54999").rstrip("/")
_SVC_KEY = _ENV.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
if not _SVC_KEY:
    sys.exit("FATAL: SUPABASE_SERVICE_ROLE_KEY not found (set it in .env.local).")
_ANON_KEY = _ENV.get("NEXT_PUBLIC_SUPABASE_ANON_KEY") or os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY")
if not _ANON_KEY:
    sys.exit("FATAL: NEXT_PUBLIC_SUPABASE_ANON_KEY not found (set it in .env.local).")

_SVC_HEADERS = {"apikey": _SVC_KEY, "Authorization": f"Bearer {_SVC_KEY}"}


def rest_get(path, label):
    resp = requests.get(_SUPA + "/rest/v1/" + path, headers=_SVC_HEADERS, timeout=20)
    if resp.status_code != 200:
        sys.exit(f"FATAL: PostgREST {resp.status_code} while resolving {label}: {resp.text[:300]}")
    return resp.json()


def storage_list(bucket, prefix):
    """Service-role Storage list under one prefix (no RLS, read-only)."""
    resp = requests.post(
        f"{_SUPA}/storage/v1/object/list/{bucket}",
        headers=_SVC_HEADERS,
        json={"prefix": prefix, "limit": 100, "offset": 0},
        timeout=20,
    )
    if resp.status_code != 200:
        sys.exit(f"FATAL: storage list {resp.status_code} for {bucket}: {resp.text[:300]}")
    return resp.json()


def resolve_admin_user_id():
    """Admin auth user id via the password grant (storage prefix owner).

    Same sign-in the browser session gets (see tests/search-global-verify.py);
    avoids the GoTrue admin list endpoint.
    """
    resp = requests.post(
        f"{_SUPA}/auth/v1/token?grant_type=password",
        headers={"apikey": _ANON_KEY, "Content-Type": "application/json"},
        json={"email": "admin@rems-dev.test", "password": "password123"},
        timeout=20,
    )
    if resp.status_code != 200:
        sys.exit(f"FATAL: admin sign-in failed: {resp.status_code} {resp.text[:300]}")
    uid = (resp.json().get("user") or {}).get("id")
    if not uid:
        sys.exit("FATAL: admin sign-in returned no user id.")
    return uid


# ---------------------------------------------------------------------------
# 1. Dead-code removal (static check, no browser needed)
# ---------------------------------------------------------------------------
def check_dead_code():
    print("phase: dead-code removal", flush=True)
    hits = []
    for root in ("app", "components", "lib", "hooks", "utils", "types"):
        for dirpath, _dirnames, filenames in os.walk(root):
            for fn in filenames:
                if not fn.endswith((".ts", ".tsx", ".js", ".jsx")):
                    continue
                path = os.path.join(dirpath, fn)
                try:
                    with open(path, "r", encoding="utf-8", errors="replace") as fh:
                        src = fh.read()
                except OSError:
                    continue
                if "documentRemoveAction" in src or '"@/app/actions/document"' in src:
                    hits.append(path)
    record("no live reference to removed documentRemoveAction path", not hits, ", ".join(hits[:3]))
    record("app/actions/document.ts removed", not os.path.exists("app/actions/document.ts"))
    try:
        with open("lib/services/document.service.ts", "r", encoding="utf-8") as fh:
            service_src = fh.read()
    except OSError as exc:
        record("document.service.ts remove() removed", False, f"missing service file: {exc}")
        return
    record("document.service.ts remove() removed",
           "export async function remove(" not in service_src
           and "NotFoundError" not in service_src)


# ---------------------------------------------------------------------------
# Browser phases
# ---------------------------------------------------------------------------
def login_as(cdp, email, password):
    if email == "admin@rems-dev.test":
        # The seeded admin is MFA-enrolled: reuse the harness MFA-aware login
        # (same convention as tests/receipt-record-verify.py via h.login).
        h.login(cdp)
        return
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


def api_json(cdp, url):
    """fetch (redirects followed) -> [status, bodyText] for non-redirect outcomes."""
    expr = (
        "fetch(%s, {headers: {'Accept': 'application/json'}})"
        ".then(function(r){ return r.text().then(function(t){ return [r.status, t]; }); })"
        ".catch(function(e){ return ['ERR:' + e.message, null]; })"
        % json.dumps(url)
    )
    return h.js(cdp, expr)


def download_fetch(cdp, url):
    expr = (
        "fetch(%s)"
        ".then(function(r){ return Promise.all([r.status, r.headers.get('content-type')]); })"
        ".catch(function(e){ return ['ERR:' + e.message, null]; })"
        % json.dumps(url)
    )
    return h.js(cdp, expr)


def upload_fetch(cdp, url, fields):
    """Browser multipart POST (session cookies) -> [status, bodyText]."""
    appends = "".join(
        "fd.append(%s, %s);" % (json.dumps(k), json.dumps(v)) for k, v in fields
    )
    expr = (
        "(function(){"
        "var bin=atob('%s');var arr=new Uint8Array(bin.length);"
        "for(var i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);"
        "var fd=new FormData();"
        "fd.append('file', new File([arr], 'scratch-reliability.png', {type:'image/png'}));"
        "%s"
        "return fetch(%s, {method:'POST', body: fd})"
        ".then(function(r){ return r.text().then(function(t){ return [r.status, t]; }); })"
        ".catch(function(e){ return ['ERR:' + e.message, null]; });"
        "})()"
        % (PNG_B64, appends, json.dumps(url))
    )
    return h.js(cdp, expr)


def run_upload_orphan_phase(admin_uid):
    print("phase: upload orphan cleanup (scratch fixtures)", flush=True)
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable"); cdp.send("Page.enable"); cdp.send("Log.enable")
        login_as(cdp, "admin@rems-dev.test", "password123")

        # --- customer upload: upload OK, metadata validation fails --------
        cust_entity = str(uuid.uuid4())
        st, bodytxt = upload_fetch(cdp, "/api/documents/upload?kind=customer",
                                   [("id", cust_entity), ("documentType", "NOT_A_TYPE")])
        record("customer upload: metadata failure surfaces as 500",
               st == 500 and '"ok":true' not in (bodytxt or ""),
               f"status={st} body={(bodytxt or '')[:120]}")
        orphans = storage_list("customer-documents", f"{admin_uid}/{cust_entity}/")
        record("customer upload: no orphaned storage object remains",
               orphans == [], f"{len(orphans)} object(s) under scratch prefix")
        rows = rest_get("customer_documents?select=id&original_filename=eq.scratch-reliability.png",
                        "scratch customer doc")
        record("customer upload: no metadata row created", rows == [], f"{len(rows)} row(s)")

        # --- BMR upload ----------------------------------------------------
        bmr_entity = str(uuid.uuid4())
        st, bodytxt = upload_fetch(cdp, "/api/documents/upload?kind=bmr",
                                   [("id", bmr_entity), ("documentType", "NOT_A_TYPE")])
        record("bmr upload: metadata failure surfaces as 500",
               st == 500 and '"ok":true' not in (bodytxt or ""),
               f"status={st} body={(bodytxt or '')[:120]}")
        orphans = storage_list("bmr-documents", f"{admin_uid}/{bmr_entity}/")
        record("bmr upload: no orphaned storage object remains",
               orphans == [], f"{len(orphans)} object(s) under scratch prefix")

        # --- land registration upload --------------------------------------
        lr_entity = str(uuid.uuid4())
        st, bodytxt = upload_fetch(cdp, "/api/land-registrations/documents/upload",
                                   [("registrationId", lr_entity)])
        record("land-reg upload: unknown registration fails cleanly",
               st == 500 and "Land registration not found" in (bodytxt or ""),
               f"status={st} body={(bodytxt or '')[:120]}")
        orphans = storage_list("land-registration-documents", f"{admin_uid}/{lr_entity}/")
        record("land-reg upload: no orphaned storage object remains",
               orphans == [], f"{len(orphans)} object(s) under scratch prefix")

        cdp.listen()
        record("upload phase: console clean", len(cdp.console_errors) == 0,
               "; ".join(cdp.console_errors[:2]))
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


def run_download_phase(scratch_doc_id):
    print("phase: download missing-object handling", flush=True)
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable"); cdp.send("Page.enable"); cdp.send("Log.enable")
        login_as(cdp, "admin@rems-dev.test", "password123")

        # Case B: metadata exists, Storage object missing -> 404 (was 500)
        st, bodytxt = api_json(cdp, f"/api/documents/download?type=customer&id={scratch_doc_id}")
        ok_body = bool(bodytxt) and "Document file not found" in bodytxt and "Unable to access file" not in bodytxt
        record("download: metadata + missing object -> 404 (not 500)",
               st == 404 and ok_body, f"status={st} body={(bodytxt or '')[:120]}")

        # Case A: unknown id -> 404 (unchanged)
        st, _ = api_fetch(cdp, f"/api/documents/download?type=customer&id={FAKE_UUID}")
        record("download: unknown id -> 404", st == 404, f"status={st}")

        # DEMO downloads still work (no DEMO object was touched)
        demo = {}
        rows = rest_get(
            "bmr_documents?select=id&original_filename=eq.DEMO-BMR-Agreement-A.pdf&is_current=is.true",
            "DEMO BMR doc")
        demo["bmr_doc"] = rows[0]["id"] if rows else None
        rows = rest_get(
            "customer_documents?select=id&original_filename=eq.DEMO-Customer-01.pdf&is_current=is.true",
            "DEMO customer doc")
        demo["cust_doc"] = rows[0]["id"] if rows else None
        rows = rest_get("land_registrations?select=id&deed_number=eq.DEMO-DEED-2025-0001",
                        "DEMO deed LR")
        demo["deed_lr"] = rows[0]["id"] if rows else None
        if not all(demo.values()):
            sys.exit("FATAL: DEMO fixture(s) missing - run demo_seed.sql + demo_documents.ps1 first.")

        st1, ctype1 = download_fetch(cdp, f"/api/documents/download?type=bmr&id={demo['bmr_doc']}")
        record("download: DEMO BMR doc still opens",
               st1 == 200 and bool(ctype1 and "pdf" in ctype1), f"status={st1} ctype={ctype1}")
        st2, ctype2 = download_fetch(cdp, f"/api/documents/download?type=customer&id={demo['cust_doc']}")
        record("download: DEMO customer doc still opens",
               st2 == 200 and bool(ctype2 and "pdf" in ctype2), f"status={st2} ctype={ctype2}")
        st3, ctype3 = download_fetch(cdp, f"/api/land-registrations/documents/download?id={demo['deed_lr']}")
        record("download: DEMO land-reg deed still opens",
               st3 == 200 and bool(ctype3 and "pdf" in ctype3), f"status={st3} ctype={ctype3}")

        cdp.listen()
        record("download phase: console clean", len(cdp.console_errors) == 0,
               "; ".join(cdp.console_errors[:2]))
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()

    # STAFF denial stays 404 for another user's (admin's) documents.
    chrome2 = h.launch_chrome()
    cdp2 = None
    try:
        cdp2 = h.CDP(h.get_page_ws())
        cdp2.send("Runtime.enable"); cdp2.send("Page.enable"); cdp2.send("Log.enable")
        login_as(cdp2, "staff@rems-dev.test", "password123")
        st4, _ = api_fetch(cdp2, f"/api/documents/download?type=customer&id={scratch_doc_id}")
        record("download: staff -> admin's scratch doc 404", st4 == 404, f"status={st4}")
        st5, _ = api_fetch(cdp2, f"/api/documents/download?type=customer&id={demo['cust_doc']}")
        record("download: staff -> DEMO customer doc 404", st5 == 404, f"status={st5}")
        st6, _ = api_fetch(cdp2, f"/api/land-registrations/documents/download?id={demo['deed_lr']}")
        record("download: staff -> DEMO deed 404", st6 == 404, f"status={st6}")
    finally:
        if cdp2:
            cdp2.close()
        chrome2.terminate()



def main():
    check_dead_code()

    admin_uid = resolve_admin_user_id()
    print(f"fixture: admin storage prefix owner={admin_uid}", flush=True)

    # Scratch missing-object fixture: metadata row with is_current=false
    # (outside the current-version unique index) pointing at a Storage key
    # that does not exist. Deleted again in finally. No DEMO row is touched.
    scratch_doc_id = str(uuid.uuid4())
    scratch_key = f"{admin_uid}/{uuid.uuid4()}/missing-object-regression.png"
    customers = rest_get("customers?select=id&order=created_at.asc&limit=1", "any customer")
    if not customers:
        sys.exit("FATAL: no customers found for the scratch document FK.")
    ins = requests.post(
        _SUPA + "/rest/v1/customer_documents",
        headers={**_SVC_HEADERS, "Prefer": "return=minimal"},
        json={
            "id": scratch_doc_id,
            "customer_id": customers[0]["id"],
            "document_type": "OTHER",
            "storage_key": scratch_key,
            "original_filename": "RELIABILITY-SCRATCH-missing-object.png",
            "mime_type": "image/png",
            "file_size_bytes": 70,
            "version": 0,
            "is_current": False,
            "uploaded_by": admin_uid,
        },
        timeout=20,
    )
    if ins.status_code not in (200, 201):
        sys.exit(f"FATAL: cannot insert scratch customer document: {ins.status_code} {ins.text[:300]}")
    print(f"fixture: scratch missing-object doc id={scratch_doc_id}", flush=True)

    try:
        run_upload_orphan_phase(admin_uid)
        run_download_phase(scratch_doc_id)
    finally:
        dele = requests.delete(
            _SUPA + f"/rest/v1/customer_documents?id=eq.{scratch_doc_id}",
            headers=_SVC_HEADERS, timeout=20)
        print(f"cleanup: scratch metadata row removed ({dele.status_code})", flush=True)

    passed = sum(1 for _, ok, _ in results if ok)
    failed = [name for name, ok, _ in results if not ok]
    print(
        f"\nDOCUMENTS RELIABILITY VERIFY: {'PASS' if not failed else 'FAIL'} "
        f"({passed}/{len(results)} checks passed)",
        flush=True,
    )
    for name, _, detail in [r for r in results if not r[1]]:
        print(f"  FAIL {name}: {detail}", flush=True)
    sys.exit(0 if not failed else 1)


if __name__ == "__main__":
    main()
