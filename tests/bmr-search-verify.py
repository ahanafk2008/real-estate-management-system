"""
Live browser verification for the BMR search picker on /financial/payments/new.

The Record Payment page's BMR picker must support ONE search box that finds
BMRs by either BMR number or customer name, without weakening RLS:

  A. BMR-number search      -> "100" returns BMR 100
  B. Exact customer name    -> "Asif Rahman" returns ALL their BMRs
  C. Partial customer name  -> "Asif" returns the same BMRs
  D. Multiple-BMR customer  -> every BMR of a multi-BMR customer appears
  E. No-match               -> clean "no results" state
  F. Selection              -> clicks through to the Record Payment wizard

Drives a real (headless) Chrome via CDP against the local dev server, using
the exact helper harness from tests/settlement-runtime-verify.py (the same
pattern as tests/receipt-record-verify.py). No React state is manipulated;
every assertion goes through the real UI (input -> Find -> rows -> click).
DB fixtures are read via the Supabase REST API with the service-role key only
to compute the *expected* results, never to drive the page.

Run from the repo root while `next dev` and Supabase are up:
    python tests/bmr-search-verify.py
"""
import importlib.util
import base64
import hashlib
import hmac
import json
import os
import re
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

spec = importlib.util.spec_from_file_location("srv", os.path.join(os.path.dirname(__file__), "settlement-runtime-verify.py"))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)
# NOTE: settlement-runtime-verify.py already replaced sys.stdout with a UTF-8
# wrapper at import time; do NOT wrap it again.

SUPA = "http://localhost:54321"
ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]

APP_URL = h.APP_URL
results = []


def record(name, ok, detail=""):
    print(f"  {'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ""), flush=True)
    results.append((name, ok, detail))


def rest(path):
    url = SUPA + "/rest/v1" + path
    req = urllib.request.Request(url, headers={"apikey": SVC_KEY, "Authorization": "Bearer " + SVC_KEY})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"REST {e.code} for {path}: {e.read().decode('utf-8', 'replace')[:400]}")
        raise


def fetch_fixtures():
    """Expected values computed from the DB via the service role (fixtures only)."""
    fixtures = {"multi_customers": []}
    customers = rest("/customers?select=id,full_name")
    for c in customers:
        owned = rest(f"/bmr_accounts?select=bmr_number,status&customer_id=eq.{c['id']}&order=bmr_number")
        nums = [r["bmr_number"] for r in owned]
        if len(nums) > 1:
            fixtures["multi_customers"].append(
                {"id": c["id"], "full_name": c["full_name"], "bmr_numbers": sorted(nums),
                 "bmr_statuses": {r["bmr_number"]: r["status"] for r in owned}}
            )
    return fixtures


def click_button(cdp, scope_js, text):
    pred = "t === " + json.dumps(text)
    expr = f"""
    (() => {{
      const root = {scope_js} || document;
      const b = [...root.querySelectorAll('button')].find(x => {{
        const t = (x.innerText || '').trim();
        return {pred};
      }});
      if (!b || b.disabled) return false;
      b.click();
      return true;
    }})()
    """
    return h.js(cdp, expr)


def set_value(cdp, finder_expr, value):
    expr = f"""
    (() => {{
      const el = {finder_expr};
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, {json.dumps(value)});
      el.dispatchEvent(new Event('input', {{ bubbles: true }}));
      el.dispatchEvent(new Event('change', {{ bubbles: true }}));
      return true;
    }})()
    """
    return h.js(cdp, expr)


PICKER_INPUT = ("Array.from(document.querySelectorAll('input'))"
                ".find(i => (i.placeholder||'').includes('BMR number or customer name'))")
MAIN = "document.querySelector('main')"
NO_RESULTS = "document.body.innerText.includes('No matching BMR or customer.')"


def picker_rows(cdp):
    out = h.js(cdp, "Array.from(document.querySelectorAll('main ul li')).map(li => li.innerText || '')")
    return [r for r in (out or []) if r]


def button_state(cdp):
    return h.js(
        cdp,
        """(() => {
        const b = [...document.querySelectorAll('main button')].find(x => {
          const t = (x.innerText || '').trim();
          return t === 'Find' || t === 'Searching…';
        });
        return b ? (b.innerText || '').trim() : null;
      })()""",
    )


def search_for(cdp, text, timeout=25):
    """Type into the picker, click Find, wait for the search to settle."""
    h.wait_for(cdp, f"({PICKER_INPUT}) !== null", timeout=15)
    assert set_value(cdp, PICKER_INPUT, text), "could not set picker value"
    time.sleep(0.2)
    find_enabled = (
        "(() => { const b = [...document.querySelectorAll('main button')]"
        ".find(x => (x.innerText||'').trim() === 'Find'); "
        "return b && !b.disabled ? 'Find' : null; })()"
    )
    h.wait_for(cdp, f"({find_enabled}) === 'Find'", timeout=10)
    assert click_button(cdp, MAIN, "Find"), "Find button not clickable"
    # Wait for the request to settle: the button cycles to "Searching…" and
    # back, and either result rows or the no-results message are visible.
    deadline = time.time() + timeout
    while time.time() < deadline:
        state = button_state(cdp)
        rows = picker_rows(cdp)
        nores = h.js(cdp, NO_RESULTS)
        if state == "Find" and (rows or nores):
            time.sleep(0.4)
            return
        time.sleep(0.25)
    raise Exception(f"search never settled for: {text!r} (state={button_state(cdp)!r})")


def row_numbers(cdp):
    return sorted({int(m) for r in picker_rows(cdp) for m in re.findall(r"BMR (\d+)", r)})


STATUS_LABEL = {"ACTIVE": "Active", "COMPLETED": "Completed", "CANCELLED": "Cancelled"}

# --------------------------------------------------------------------------
# MFA-aware login (the seeded admin has TOTP enrolled; secret persisted in
# scripts/_mfa_secret.txt by scripts/e2e-settlement-create-verify.py).
# --------------------------------------------------------------------------
MFA_SECRET_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts", "_mfa_secret.txt")


def totp_code(secret):
    s = secret.replace(" ", "").replace("-", "").upper()
    key = base64.b32decode(s + "=" * ((8 - len(s) % 8) % 8))
    counter = int(time.time()) // 30
    hh = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    idx = hh[-1] & 0xF
    val = ((hh[idx] & 0x7F) << 24) | (hh[idx + 1] << 16) | (hh[idx + 2] << 8) | hh[idx + 3]
    return "%06d" % (val % 1000000)


def set_field(cdp, sel, value):
    expr = f"""(() => {{
      const el = document.querySelector({json.dumps(sel)});
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, {json.dumps(value)});
      el.dispatchEvent(new Event('input', {{ bubbles: true }}));
      el.dispatchEvent(new Event('change', {{ bubbles: true }}));
      return true;
    }})()"""
    return h.js(cdp, expr)


def mfa_secret():
    try:
        with open(MFA_SECRET_FILE, "r", encoding="utf-8") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def solve_challenge(cdp, secret):
    for _ in range(4):
        set_field(cdp, "#totp-code", totp_code(secret))
        h.js(cdp, "document.querySelector('form').requestSubmit()")
        deadline = time.time() + 20
        while time.time() < deadline:
            p = h.js(cdp, "window.location.pathname") or ""
            if p not in ("/auth/mfa-challenge", "/login"):
                return True
            time.sleep(0.5)
        time.sleep(2)
    return False


def login_mfa(cdp):
    h.navigate(cdp, f"{APP_URL}/login")
    h.wait_for(cdp, "document.querySelector('#email') !== null", timeout=20)
    assert set_field(cdp, "#email", h.EMAIL), "email field not found"
    assert set_field(cdp, "#password", h.PASSWORD), "password field not found"
    h.js(cdp, "document.querySelector('form').requestSubmit()")
    deadline = time.time() + 90
    while time.time() < deadline:
        p = h.js(cdp, "window.location.pathname") or ""
        if p == "/dashboard":
            return True
        if p == "/auth/mfa-challenge" and solve_challenge(cdp, mfa_secret()):
            h.wait_for(cdp, "window.location.pathname === '/dashboard'", timeout=30)
            return True
        time.sleep(0.5)
    return False


def main():
    fixtures = fetch_fixtures()
    multi = fixtures["multi_customers"]
    record("fixtures: found >=1 multi-BMR customer", len(multi) > 0,
           "; ".join(f"{c['full_name']}->{c['bmr_numbers']}" for c in multi[:3]) or "none")
    asif = next((c for c in multi if "Asif" in c["full_name"]), None)
    record("fixtures: Asif Rahman owns multiple BMRs", asif is not None,
           json.dumps(asif["bmr_numbers"]) if asif else "not found")
    expected_bmr100_id = rest("/bmr_accounts?select=id&bmr_number=eq.100")[0]["id"]

    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")
        assert login_mfa(cdp), "MFA-aware login failed"

        # ---- 0. Picker UI -------------------------------------------
        h.navigate(cdp, f"{APP_URL}/financial/payments/new")
        ph = h.js(cdp, f"({PICKER_INPUT}) ? ({PICKER_INPUT}).placeholder : ''")
        record("0: picker placeholder advertises name search",
               "BMR number or customer name" in ph, ph)

        # ---- A. BMR-number search ----------------------------------
        search_for(cdp, "100")
        recs = [r for r in picker_rows(cdp) if re.match(r"BMR 100\b", r.strip())]
        rec = recs[0] if recs else ""
        nums = row_numbers(cdp)
        record("A: BMR-number search finds BMR 100",
               bool(rec) and nums == [100], f"numbers={nums}")
        record("A: row identifies customer, status, remaining",
               ("Asif Rahman (fake)" in rec and "Remaining" in rec and
                any(s in rec for s in ("Active", "Cancelled", "Completed"))),
               rec.replace("\n", " | ")[:160])

        # ---- B. Exact customer name --------------------------------
        search_for(cdp, "Asif Rahman")
        nums = row_numbers(cdp)
        record("B: exact name returns ALL of Asif Rahman's BMRs",
               set(nums) == set(asif["bmr_numbers"]),
               f"got={nums} want={asif['bmr_numbers']}")
        rows = picker_rows(cdp)
        statuses_ok = all(
            any(STATUS_LABEL.get(asif["bmr_statuses"].get(n), "") in r and "Remaining" in r
                for r in rows)
            for n in asif["bmr_numbers"]
        )
        record("B: every row shows its status + remaining",
               statuses_ok, f"{len(rows)} rows")

        # ---- C. Partial customer name ------------------------------
        search_for(cdp, "Asif")
        nums = row_numbers(cdp)
        record("C: partial name 'Asif' returns the same BMRs",
               set(nums) == set(asif["bmr_numbers"]),
               f"got={nums} want={asif['bmr_numbers']}")

        # ---- D. Every multi-BMR customer's BMRs all appear ---------
        d_checked = 0
        for c in multi[:2]:
            search_for(cdp, c["full_name"])
            nums = row_numbers(cdp)
            ok = set(nums) == set(c["bmr_numbers"])
            d_checked += 1
            record(f"D: '{c['full_name']}' returns all {len(c['bmr_numbers'])} BMRs",
                   ok, f"got={nums} want={c['bmr_numbers']}")
        record("D: multi-BMR customer coverage (>=1 checked)",
               d_checked >= 1, f"checked {d_checked} customer(s)")


# ---- E. No-match search -----------------------------------
        search_for(cdp, "Zxqj NoName 42424271")
        rows = picker_rows(cdp)
        nores = h.js(cdp, NO_RESULTS)
        record("E: nonexistent name -> clean no-results state",
               len(rows) == 0 and nores, f"rows={len(rows)} nores={nores}")
        search_for(cdp, "99123")
        rows = picker_rows(cdp)
        nores = h.js(cdp, NO_RESULTS)
        record("E: nonexistent BMR number -> clean no-results state",
               len(rows) == 0 and nores, f"rows={len(rows)} nores={nores}")

        # ---- F. Selection -> Record Payment wizard -----------------
        search_for(cdp, "100")
        clicked = h.js(cdp, """
            (() => {
              const li = [...document.querySelectorAll('main ul li')].find(x => (x.innerText || '').match(/BMR 100\\b/));
              if (!li) return false;
              const b = li.querySelector('button');
              if (!b || b.disabled) return false;
              b.click();
              return true;
            })()
        """)
        record("F: result row clickable", clicked, "")
        h.wait_for(cdp,
                   "window.location.pathname === '/financial/payments/new' && window.location.search.includes('bmr=')",
                   timeout=20)
        h.wait_for(cdp,
                   "document.body.innerText.toLowerCase().includes('total outstanding balance')",
                   timeout=25)
        time.sleep(0.5)
        cdp.listen()
        url = h.js(cdp, "window.location.href")
        body = h.js(cdp, "document.body.innerText")
        lbody = body.lower()
        record("F: navigates to ?bmr=<selected id>",
               expected_bmr100_id in url, url.split("?")[-1][:80])
        record("F: wizard header shows selected BMR + customer",
               "BMR 100 ·" in body.replace("\u00a0", " ") and "Asif Rahman (fake)" in body,
               "wizard rendered")
        record("F: payment form (step 1) rendered",
               "payment information" in lbody and "amount (৳) *" in lbody and "payment date" in lbody,
               "")

        # ---- G. Console errors -------------------------------------
        cdp.listen()
        record("G: no console errors during the flow",
               len(cdp.console_errors) == 0, "; ".join(cdp.console_errors[:3]))

    finally:
        if cdp:
            cdp.close()
        chrome.terminate()

    passed = sum(1 for _, ok, _ in results if ok)
    print(f"\n{passed}/{len(results)} checks passed", flush=True)
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()