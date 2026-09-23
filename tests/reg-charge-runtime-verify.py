"""Runtime verification for Registration Charges + theme inline script (CDP).

Drives a headless Chrome over the DevTools Protocol against the local dev
server (same harness family as tests/financial-module-verify.py and
tests/alloc-ux-verify.py). Every `record(...)` reflects a browser-observed
condition — no DB queries are used to fabricate UI results.

Verifies, end to end:

  * BMR detail page (no schema-cache error), Registration tab, add charge,
    Details dialog (charge type / BMR / payable / paid / outstanding),
    History dialog (create/edit/void activity), edit payable
    20,000 -> 22,000, void business rules (unpaid can be voided /
    soft-cancelled / history kept; paid cannot)
  * Payment-state display via EXISTING DEMO data (read-only): a partially
    paid DEMO registration charge — payment-state pill, void disabled,
    below-paid edit rejection, Details with PAYMENT HISTORY — plus its
    payment detail (REG_CHARGE allocation) and the refund wizard's
    refundable REG_CHARGE target. Nothing is ever recorded or refunded
    against DEMO data, so legitimate DEMO financial history is untouched.
  * Global /financial/registration-charges: load, search, status filter,
    Details, Edit, Void business rules
  * Theme: light / dark / system on /bmrs/[id], /financial/registration-charges
    and /settings plus client navigation, and the absence of
    "Encountered a script tag while rendering React component"

Repeatability design (no `supabase db reset` required):

  * Every record a run creates carries a unique per-run marker:
    `RUNTIME-VERIFY <timestamp>`. Rows of previous runs can therefore never
    collide with this run's text searches, and test rows can never be
    mistaken for DEMO data.
  * Charges are never deletable (trg_registration_charges_no_delete), so the
    run's own charge is VOIDED through the normal UI at the end of the run —
    legitimate, because it never received payments. It stays behind only as
    an inert, clearly marked CANCELLED row that later runs ignore.
  * At startup the test detects leftovers of earlier runs (descriptions
    "Runtime verification fee" / "Void test charge", with or without the
    marker): inert voided rows are ignored; unpaid leftovers are voided
    through the UI right there; leftovers WITH recorded payments are left
    untouched (business rule: a charge with recorded payments cannot be
    voided) and are inert for the run thanks to the unique marker.
"""
import base64
import hashlib
import hmac
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
from urllib.parse import quote

import requests
import websocket

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9227
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-reg-charge-verify")
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"

# Unique per-run marker embedded in every record this run creates. Rows left
# behind by previous runs can therefore never collide with this run's text
# searches, and test rows can never be mistaken for DEMO data.
RUN_STAMP = time.strftime("%Y%m%d-%H%M%S")
ARTIFACT_MARKER = f"RUNTIME-VERIFY {RUN_STAMP}"
CHARGE_DESC = f"Runtime verification fee ({ARTIFACT_MARKER})"

# Descriptions written by pre-marker runs of this test. Rows matching these
# are prior test artifacts (never legitimate DEMO data): DEMO resolution
# skips them, and unpaid ones are voided through the UI at startup.
LEGACY_CHARGE_DESC = "Runtime verification fee"
LEGACY_VOID_DESC = "Void test charge"
ARTIFACT_TEXTS = (LEGACY_CHARGE_DESC, LEGACY_VOID_DESC)

# Resolved at runtime from the global registration charges page:
#   BMR_ID / BMR_DISPLAY_NAME / BMR_NUMBER — the DEMO BMR that receives this
#     run's disposable charge (an existing DEMO BMR, never a test artifact);
#   PAID_DEMO — an existing partially-paid DEMO registration charge used for
#     the read-only payment-state assertions;
#   PAYMENT_PATH — the DEMO payment carrying that charge's REG_CHARGE
#     allocation (resolved from the charge's Details dialog);
#   BASE_PAYABLE / BASE_PAID — the BMR's registration-ledger baseline, so the
#     run can prove the ledger is restored after its charge is voided.
BMR_ID = None
BMR_DISPLAY_NAME = None
BMR_NUMBER = None
PAID_DEMO = None
PAYMENT_PATH = None
BASE_PAYABLE = None
BASE_PAID = None

THEME_ROUTES = [
    "/financial/registration-charges",
    "/settings",
]

results = []
console_errors = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}", flush=True)


class CDP:
    """Minimal CDP client with a background reader thread."""

    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30)
        self.msg_id = 0
        self.responses = {}
        self.events = []
        self.lock = threading.Lock()
        self.thread = threading.Thread(target=self._read_loop, daemon=True)
        self.thread.start()

    def _read_loop(self):
        try:
            while True:
                msg = json.loads(self.ws.recv())
                if "id" in msg:
                    with self.lock:
                        self.responses[msg["id"]] = msg
                else:
                    self.events.append(msg)
                    method = msg.get("method", "")
                    if method in ("Runtime.consoleAPICalled", "Log.entryAdded"):
                        text = json.dumps(msg["params"])
                        if any(
                            k in text
                            for k in (
                                "Encountered a script tag",
                                "schema cache",
                                "PGRST",
                            )
                        ):
                            console_errors.append(text[:600])
                    elif method == "Runtime.exceptionThrown":
                        console_errors.append(json.dumps(msg["params"])[:600])
        except Exception:
            pass

    def send(self, method, params=None, timeout=30):
        with self.lock:
            self.msg_id += 1
            mid = self.msg_id
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self.lock:
                if mid in self.responses:
                    resp = self.responses.pop(mid)
                    if "error" in resp:
                        raise Exception(f"CDP error {method}: {resp['error']}")
                    return resp.get("result", {})
            time.sleep(0.02)
        raise Exception(f"CDP timeout waiting for {method}")

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def launch_chrome():
    shutil.rmtree(USER_DATA_DIR, ignore_errors=True)
    proc = subprocess.Popen(
        [
            CHROME_PATH,
            f"--remote-debugging-port={CDP_PORT}",
            f"--user-data-dir={USER_DATA_DIR}",
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--remote-allow-origins=*",
            "--window-size=1920,1080",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(50):
        try:
            if requests.get(f"http://localhost:{CDP_PORT}/json/version", timeout=2).status_code == 200:
                return proc
        except Exception:
            pass
        time.sleep(0.2)
    raise Exception("Chrome CDP did not become ready")


def get_page_ws():
    for t in requests.get(f"http://localhost:{CDP_PORT}/json", timeout=5).json():
        if t.get("type") == "page":
            return t["webSocketDebuggerUrl"]
    raise Exception("No page target found")


def js(cdp, expression):
    result = cdp.send(
        "Runtime.evaluate",
        {"expression": expression, "returnByValue": True, "awaitPromise": True},
    )
    if "exceptionDetails" in result:
        raise Exception(f"JS error: {result['exceptionDetails']}")
    return result.get("result", {}).get("value")


def page_snapshot(cdp):
    """Diagnostic snapshot: current URL, page title and visible body text."""
    try:
        return json.dumps(
            {
                "url": js(cdp, "location.href"),
                "title": js(cdp, "document.title"),
                "body": (
                    js(cdp, "document.body ? document.body.innerText.slice(0, 500) : '(no body yet)'")
                    or "(empty body)"
                ),
            },
            ensure_ascii=False,
        )
    except Exception as exc:
        return f"<snapshot unavailable: {exc}>"


def wait_for(cdp, expression, timeout=25, interval=0.3):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            val = js(cdp, expression)
            if val:
                return val
        except Exception:
            pass
        time.sleep(interval)
    raise Exception(f"Timed out waiting for: {expression}\n{page_snapshot(cdp)}")


def navigate(cdp, url):
    cdp.send("Page.navigate", {"url": url})
    time.sleep(1.4)


# ---------------------------------------------------------------------------
# Native value setters (proven pattern from tests/alloc-ux-verify.py):
# write through the prototype getter/setter so React's value tracker observes
# the change, then dispatch the matching UI event. Inputs -> 'input';
# selects -> 'change'; textareas -> 'input'. The element is verified to exist
# BEFORE the setter is invoked so a missing control fails with a useful
# diagnostic instead of "Cannot read properties of undefined (reading 'call')".
# ---------------------------------------------------------------------------
SET_INPUT_VALUE = (
    "(function(el, value){"
    "  if (!el) return false;"
    "  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value);"
    "  el.dispatchEvent(new Event('input', { bubbles: true }));"
    "  return true;"
    "})"
)

SET_SELECT_VALUE = (
    "(function(el, value){"
    "  if (!el) return false;"
    "  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(el, value);"
    "  el.dispatchEvent(new Event('change', { bubbles: true }));"
    "  return true;"
    "})"
)

SET_TEXTAREA_VALUE = (
    "(function(el, value){"
    "  if (!el) return false;"
    "  Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, value);"
    "  el.dispatchEvent(new Event('input', { bubbles: true }));"
    "  return true;"
    "})"
)


def require_el(cdp, selector, what):
    """Assert an element exists before interacting; otherwise fail loudly."""
    info = js(
        cdp,
        "(function(){"
        "  var el = document.querySelector('" + selector + "');"
        "  if (el) return { found: true };"
        "  return { found: false, url: location.href, title: document.title,"
        "          body: document.body ? document.body.innerText.slice(0, 600) : '(no body)' };"
        "})()",
    )
    if not info or not info.get("found"):
        raise Exception(
            "Element required for `%s` was not found.\n"
            "  selector: %s\n"
            "  URL: %s\n"
            "  title: %s\n"
            "  visible body text:\n%s\n"
            % (what, selector, (info or {}).get("url"), (info or {}).get("title"), (info or {}).get("body"))
        )


def set_input(cdp, selector, what, value):
    require_el(cdp, selector, what)
    js(cdp, SET_INPUT_VALUE + "(document.querySelector('%s'), '%s')" % (selector, value))


def set_select(cdp, selector, what, value):
    require_el(cdp, selector, what)
    js(cdp, SET_SELECT_VALUE + "(document.querySelector('%s'), '%s')" % (selector, value))


def set_textarea(cdp, selector, what, value):
    require_el(cdp, selector, what)
    js(cdp, SET_TEXTAREA_VALUE + "(document.querySelector('%s'), '%s')" % (selector, value))


FIND_ROW = (
    "(function(){"
    "  var rows = Array.from(document.querySelectorAll('table tbody tr'));"
    "  var row = rows.find(function(r){ return r.innerText.indexOf('%s') >= 0; });"
    "  if (!row) return null;"
    "  var cells = Array.from(row.querySelectorAll('td')).map(function(td){ return td.innerText.trim(); });"
    "  var actions = Array.from(row.querySelectorAll('button')).map(function(b){"
    "    return { label: b.innerText.trim(), disabled: b.disabled };"
    "  });"
    "  return { cells: cells, actions: actions };"
    "})()"
)


def find_row_now(cdp, needle):
    row = js(cdp, FIND_ROW % needle)
    return row if isinstance(row, dict) else None


def reg_amount(text):
    digits = "".join(ch for ch in text if ch.isdigit() or ch == ".")
    return float(digits) if digits else None


def click_button(cdp, label):
    """Click a button whose trimmed innerText equals `label`."""
    return bool(
        js(
            cdp,
            "(function(){"
            "  var b = Array.from(document.querySelectorAll('button'))"
            "    .find(function(b){ return b.innerText.trim() === '%s' && !b.disabled; });"
            "  if (!b) return false; b.click(); return true;"
            "})()" % label,
        )
    )


ROW_ACTION_JS = (
    "(function(){"
    "  var rows = Array.from(document.querySelectorAll('table tbody tr'));"
    "  var row = rows.find(function(r){"
    "    var t = r.innerText;"
    "    if (t.indexOf('%(needle)s') < 0) return false;"
    "    if ('%(require)s' !== '' && t.indexOf('%(require)s') < 0) return false;"
    "    if ('%(exclude)s' !== '' && t.indexOf('%(exclude)s') >= 0) return false;"
    "    return true;"
    "  });"
    "  if (!row) return false;"
    "  var b = Array.from(row.querySelectorAll('button'))"
    "    .find(function(b){ return b.innerText.trim() === '%(label)s' && !b.disabled; });"
    "  if (!b) return false;"
    "  b.click(); return true;"
    "})()"
)


def click_row_action(cdp, needle, label, require="", exclude=""):
    """Click a row action on the first row whose text contains `needle`
    (optionally also `require`, and never `exclude`) whose `%label%` button
    is enabled. Returns True when the click happened."""
    return bool(
        js(
            cdp,
            ROW_ACTION_JS
            % {"needle": needle, "require": require, "exclude": exclude, "label": label},
        )
    )


FIND_ROW2 = (
    "(function(){"
    "  var rows = Array.from(document.querySelectorAll('table tbody tr'));"
    "  var row = rows.find(function(r){"
    "    return r.innerText.indexOf('%s') >= 0 && r.innerText.indexOf('%s') >= 0; });"
    "  if (!row) return null;"
    "  var cells = Array.from(row.querySelectorAll('td')).map(function(td){ return td.innerText.trim(); });"
    "  var actions = Array.from(row.querySelectorAll('button')).map(function(b){"
    "    return { label: b.innerText.trim(), disabled: b.disabled };"
    "  });"
    "  return { cells: cells, actions: actions };"
    "})()"
)


def find_row2_now(cdp, needle_a, needle_b):
    row = js(cdp, FIND_ROW2 % (needle_a, needle_b))
    return row if isinstance(row, dict) else None


SCAN_ROWS_JS = (
    "(function(){"
    "  return Array.from(document.querySelectorAll('table tbody tr')).map(function(r){"
    "    var link = r.querySelector('a[href^=\"/bmrs/\"]');"
    "    var m = link ? link.getAttribute('href').match(/\\/bmrs\\/([0-9a-f-]{36})/) : null;"
    "    return { text: r.innerText,"
    "             cells: Array.from(r.querySelectorAll('td')).map(function(td){ return td.innerText.trim(); }),"
    "             bmrId: m ? m[1] : null };"
    "  });"
    "})()"
)


def scan_rows(cdp):
    rows = js(cdp, SCAN_ROWS_JS)
    return rows if isinstance(rows, list) else []


def void_charge_via_ui(cdp, needle, reason, require="", exclude=""):
    """Void the matching charge through the normal Void row action + void
    form — the same legitimate application path as production. Returns False
    when the row exposes no enabled Void action (e.g. it has payments)."""
    if not click_row_action(cdp, needle, "Void", require=require, exclude=exclude):
        return False
    wait_for(cdp, "document.getElementById('registration-charge-void-form') !== null", timeout=10)
    set_input(cdp, "#registration-charge-void-form input[name=reason]", "void reason input", reason)
    time.sleep(0.3)
    js(
        cdp,
        "Array.from(document.querySelectorAll('button'))"
        ".find(b => b.innerText.trim() === 'Void Charge' && !b.disabled).click()",
    )
    wait_for(cdp, "document.getElementById('registration-charge-void-form') === null", timeout=20)
    time.sleep(1.0)
    return True


def financial_snapshot_reg_amounts(cdp):
    """Parse the 'Registration charges payable/paid' amounts from the BMR
    financial snapshot tab."""

    body = js(cdp, "document.body.innerText") or ""

    def amount_after(label):
        idx = body.find(label)
        if idx < 0:
            return None
        m = re.search(r"[\d][\d,\.]*", body[idx + len(label): idx + len(label) + 120])
        return reg_amount(m.group(0)) if m else None

    return amount_after("Registration charges payable"), amount_after("Registration charges paid")


# The seeded admin is MFA-mandatory (00061+), so a plain credential sign-in
# lands on /auth/mfa-challenge. The TOTP secret is the one persisted by an
# earlier enrollment run (same file and convention as the settlement scripts
# under scripts/); no factor state is created, changed or bypassed here.
MFA_SECRET_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                               "..", "scripts", "_mfa_secret.txt")


def totp_code(secret):
    """RFC 6238 TOTP (SHA-1, 30s step) from a base32 secret — stdlib only."""
    s = secret.replace(" ", "").replace("-", "").upper()
    key = base64.b32decode(s + "=" * ((8 - len(s) % 8) % 8))
    counter = int(time.time()) // 30
    h = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    idx = h[-1] & 0xF
    val = ((h[idx] & 0x7F) << 24) | (h[idx + 1] << 16) | \
          (h[idx + 2] << 8) | h[idx + 3]
    return "%06d" % (val % 1000000)


def read_mfa_secret():
    try:
        with open(MFA_SECRET_FILE, "r", encoding="utf-8") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def solve_challenge(cdp):
    """Complete the TOTP challenge step the enrolled admin is routed to."""
    secret = read_mfa_secret()
    if not secret:
        return False
    for _ in range(4):
        set_input(cdp, "#totp-code", "totp code input", totp_code(secret))
        js(cdp, "document.querySelector('form').requestSubmit()")
        deadline = time.time() + 25
        while time.time() < deadline:
            path = js(cdp, "window.location.pathname") or ""
            if path not in ("/auth/mfa-challenge", "/login"):
                return True
            time.sleep(0.5)
        time.sleep(2)
    return False


def login(cdp):
    navigate(cdp, f"{APP_URL}/login")
    wait_for(cdp, "document.getElementById('email') !== null", timeout=30)
    wait_for(cdp, "document.getElementById('password') !== null", timeout=10)
    record("login: page loaded with email + password inputs", True, "path=/login")
    set_input(cdp, "#email", "email input", EMAIL)
    set_input(cdp, "#password", "password input", PASSWORD)
    js(cdp, "document.querySelector('form').requestSubmit()")

    # MFA-aware: the seeded admin completes the TOTP challenge with the
    # persisted enrollment secret before any authenticated route is asserted.
    deadline = time.time() + 120
    while time.time() < deadline:
        path = js(cdp, "window.location.pathname") or ""
        if path == "/auth/mfa-challenge":
            record("login: MFA challenge completed with persisted TOTP secret",
                   solve_challenge(cdp), "path=/auth/mfa-challenge")
            break
        if path not in ("/login", ""):
            break
        time.sleep(0.5)
    wait_for(cdp, "location.pathname !== '/login'", timeout=30)


# Charge-type option labels, mirroring the shipped dictionary in
# lib/registrations/display.ts (REGISTRATION_CHARGE_TYPE_LABELS). The Add-charge
# sheet renders the type through a custom listbox whose option rows are labelled
# with exactly these strings, so the harness selects an option by its visible
# label the way a user would. This is a read-only mirror of app constants; the
# app files are not modified by this harness.
CHARGE_TYPE_LABELS = {
    "REGISTRATION_FEE": "Registration Fee",
    "STAMP_DUTY": "Stamp Duty",
    "LOCAL_GOVERNMENT_TAX": "Local Government Tax",
    "VAT_TAX": "VAT / Applicable Tax",
    "MUTATION_NAMJARI": "Mutation / Namjari Fee",
    "DOCUMENT_DEED": "Document / Deed Fee",
    "ADJUSTMENT_DISCOUNT": "Adjustment / Discount",
    "OTHER": "Other",
}

# Selector contract of the shipped Add-charge sheet (components/registration/
# add-sheet.tsx): the type control is NOT a native <select> any more. It is a
# trigger button with aria-haspopup=listbox, a portalled div[role=listbox] of
# button[role=option] rows, and a hidden input[name=chargeType] that carries the
# submitted value.
ADD_CHARGE_FORM = "#registration-charge-form"
CHARGE_TYPE_TRIGGER = ADD_CHARGE_FORM + " button[aria-haspopup=listbox]"
CHARGE_TYPE_HIDDEN = ADD_CHARGE_FORM + " input[name=chargeType]"


def select_charge_type(cdp, charge_type_value):
    """Pick a charge type through the shipped custom listbox control.

    The option row is clicked for real (open the trigger, click the row labelled
    with the type) — selection state, the hidden form field and the control's own
    required-field handling all stay the app's own behavior. Nothing is injected
    into the form.
    """
    label = CHARGE_TYPE_LABELS.get(charge_type_value)
    if not label:
        raise Exception(f"unknown charge type: {charge_type_value!r}")
    require_el(cdp, CHARGE_TYPE_TRIGGER, "charge type listbox trigger")
    js(cdp, f"document.querySelector({json.dumps(CHARGE_TYPE_TRIGGER)}).click()")
    wait_for(
        cdp,
        "document.querySelector('[role=listbox] button[role=option]') !== null",
        timeout=10,
    )
    picked = js(
        cdp,
        "(function(){"
        "  var opts = Array.from(document.querySelectorAll('[role=listbox] button[role=option]'));"
        f"  var row = opts.find(function(b){{ return b.innerText.trim() === {json.dumps(label)}; }});"
        "  if (!row) return false;"
        "  row.click();"
        "  return true;"
        "})()",
    )
    if not picked:
        raise Exception(f"charge type option {label!r} not present in the listbox")
    # The listbox writes the submitted value into the hidden field; assert that
    # the app really registered the selection (and that the popup closed).
    wait_for(
        cdp,
        "(function(){"
        f"  var i = document.querySelector({json.dumps(CHARGE_TYPE_HIDDEN)});"
        f"  return !!i && i.value === {json.dumps(charge_type_value)};"
        "})()",
        timeout=10,
    )


def add_charge(cdp, charge_type_value, description, amount):
    wait_for(
        cdp,
        "Array.from(document.querySelectorAll('button')).some(b => b.innerText.trim() === 'Add charge')",
        timeout=20,
    )
    js(cdp, "Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Add charge').click()")
    wait_for(cdp, "document.getElementById('registration-charge-form') !== null", timeout=10)
    select_charge_type(cdp, charge_type_value)
    set_input(cdp, "#registration-charge-form input[name=description]", "description input", description)
    set_input(cdp, "#registration-charge-form input[name=amount]", "amount input", amount)
    time.sleep(0.3)
    js(
        cdp,
        "Array.from(document.querySelectorAll('button'))"
        ".find(b => b.innerText.trim() === 'Add Charge' && !b.disabled).click()",
    )
    wait_for(cdp, "document.getElementById('registration-charge-form') === null", timeout=20)
    return wait_for(cdp, FIND_ROW % description, timeout=15)


def dialog_body(cdp):
    return js(cdp, "document.body.innerText") or ""


def open_dialog(cdp, needle, label, ready_expr=None, timeout=12, require="", exclude=""):
    """Open a row-action dialog and wait for it to be present and ready."""
    click_row_action(cdp, needle, label, require=require, exclude=exclude)
    wait_for(cdp, "document.querySelector('[role=dialog], .sheet-overlay') !== null", timeout=10)
    if ready_expr:
        wait_for(cdp, ready_expr, timeout=timeout)
    return dialog_body(cdp)


def close_dialog(cdp):
    js(
        cdp,
        "(function(){"
        "  var d = Array.from(document.querySelectorAll('[role=dialog], .sheet-overlay')).pop();"
        "  if (d) { var b = d.querySelector('button[aria-label=Close]'); if (b) b.click(); }"
        "})()",
    )
    time.sleep(0.5)

def count_script_tag_errors():
    return sum(1 for e in console_errors if "Encountered a script tag" in e)


def check_theme_mode(cdp, mode, expect, route):
    js(cdp, "localStorage.setItem('theme', '%s')" % mode)
    navigate(cdp, APP_URL + route)
    wait_for(cdp, "location.pathname !== '/login'")
    time.sleep(0.6)
    theme = js(cdp, "document.documentElement.getAttribute('data-theme')")
    has_dark_class = js(cdp, "document.documentElement.classList.contains('dark')")
    ok = theme == expect and has_dark_class == (expect == "dark")
    record(f"theme: {mode} mode on {route}", ok, f"data-theme={theme}, darkClass={has_dark_class}")


def resolve_demo_targets(cdp):
    """Resolve this run's targets from the global registration charges page:

    * the DEMO BMR that receives this run's disposable test charge (skipping
      rows of previous test runs, identified by ARTIFACT_TEXTS or the
      RUNTIME-VERIFY marker);
    * an existing partially-paid DEMO registration charge for the read-only
      payment-state assertions;
    * reconciliation of prior-run leftovers: inert voided rows are ignored,
      unpaid leftovers are voided through the UI right here (the business
      rules allow voiding only charges without recorded payments), and
      leftovers with payments are reported and left untouched.
    """
    global BMR_ID, BMR_DISPLAY_NAME, BMR_NUMBER, PAID_DEMO
    page_url = f"{APP_URL}/financial/registration-charges"
    navigate(cdp, page_url)
    wait_for(cdp, "document.body.innerText.indexOf('Registration Charges') >= 0", timeout=20)
    time.sleep(0.8)
    rows = scan_rows(cdp)
    if not rows:
        raise Exception("No registration-charge rows on /financial/registration-charges")

    demo, artifacts = [], []
    for r in rows:
        if "RUNTIME-VERIFY" in r["text"] or any(t in r["text"] for t in ARTIFACT_TEXTS):
            artifacts.append(r)
        else:
            demo.append(r)
    if not demo:
        raise Exception("No DEMO registration charges found (only prior test artifacts)")

    # --- Reconcile leftovers of earlier runs of this test ---------------------
    for r in artifacts:
        cancelled = "Voided" in r["text"]
        paid = reg_amount(r["cells"][4]) if len(r["cells"]) > 4 else None
        if cancelled:
            record(
                "resolve: prior test artifact inert (voided)",
                True,
                r["text"].replace("\n", " | ")[:100],
            )
            continue
        if paid is not None and paid > 0:
            record(
                "resolve: prior test artifact left untouched (has payments)",
                True,
                f"paid={paid} — business rule forbids voiding; inert for this run",
            )
            continue
        bmr_id = r.get("bmrId")
        if not bmr_id:
            record("resolve: prior test artifact not reconcilable", False, "no BMR link on the row")
            continue
        needle = next((t for t in ARTIFACT_TEXTS if t in r["text"]), LEGACY_CHARGE_DESC)
        m = re.search(r"RUNTIME-VERIFY \d{8}-\d{6}", r["text"])
        require = m.group(0) if m else ""
        exclude = "" if m else "RUNTIME-VERIFY"
        navigate(cdp, f"{APP_URL}/bmrs/{bmr_id}?tab=registration-charges")
        wait_for(cdp, "document.body.innerText.indexOf('Registration') >= 0", timeout=25)
        time.sleep(0.8)
        voided = void_charge_via_ui(
            cdp,
            needle,
            "Prior runtime-verification artifact (unpaid) — cleaned up",
            require=require,
            exclude=exclude,
        )
        record("resolve: unpaid prior test artifact voided via UI", voided, needle)

    # --- Pick this run's targets from the DEMO rows ---------------------------
    def state_of(r):
        t = r["text"]
        if "Partially paid" in t:
            return "PARTIAL"
        if "Unpaid" in t:
            return "UNPAID"
        if "Paid" in t:
            return "PAID"
        return "OTHER"

    def type_label(r):
        return r["cells"][0].split("\n")[0].strip() if r["cells"] else ""

    # BMR for the run's disposable charge: prefer a DEMO charge with an
    # outstanding balance (an unpaid/partially-paid charge implies a mutable,
    # ACTIVE BMR).
    candidates = [r for r in demo if r.get("bmrId") and state_of(r) in ("UNPAID", "PARTIAL")]
    if not candidates:
        candidates = [r for r in demo if r.get("bmrId")]
    if not candidates:
        raise Exception("No DEMO registration charge with a BMR link found")
    pick = candidates[0]
    BMR_ID = pick["bmrId"]
    BMR_DISPLAY_NAME = pick["cells"][1] if len(pick["cells"]) > 1 else f"BMR {BMR_ID[:8]}"
    m = re.search(r"\d+", BMR_DISPLAY_NAME)
    BMR_NUMBER = m.group(0) if m else None
    if f"/bmrs/{BMR_ID}" not in THEME_ROUTES:
        THEME_ROUTES.insert(0, f"/bmrs/{BMR_ID}")
    record(
        "resolve: DEMO BMR for this run's disposable charge",
        True,
        f"BMR_ID={BMR_ID}, display={BMR_DISPLAY_NAME}",
    )

    # Partially-paid DEMO charge for the read-only payment-state checks.
    partial = [
        r
        for r in demo
        if r.get("bmrId") and state_of(r) == "PARTIAL" and type_label(r) == "Registration Fee"
    ]
    if not partial:
        partial = [r for r in demo if r.get("bmrId") and state_of(r) == "PARTIAL"]
    if partial:
        r = partial[0]
        PAID_DEMO = {
            "desc": r["cells"][0].split("\n")[-1].strip(),
            "bmr_name": r["cells"][1] if len(r["cells"]) > 1 else "",
            "amount": reg_amount(r["cells"][3]) if len(r["cells"]) > 3 else None,
            "paid": reg_amount(r["cells"][4]) if len(r["cells"]) > 4 else None,
            "outstanding": reg_amount(r["cells"][5]) if len(r["cells"]) > 5 else None,
        }
        record(
            "resolve: partially-paid DEMO charge for read-only payment-state checks",
            True,
            "%s on %s (%s/%s/%s)"
            % (
                PAID_DEMO["desc"],
                PAID_DEMO["bmr_name"],
                PAID_DEMO["amount"],
                PAID_DEMO["paid"],
                PAID_DEMO["outstanding"],
            ),
        )
    else:
        record(
            "resolve: partially-paid DEMO charge for read-only payment-state checks",
            False,
            "none found in the current DEMO data",
        )
    return BMR_ID


def verify_theme(cdp):
    # Fresh chart profile -> no stored preference -> 'system'.
    navigate(cdp, f"{APP_URL}/dashboard")
    wait_for(cdp, "location.pathname !== '/login'")
    theme = js(cdp, "document.documentElement.getAttribute('data-theme')")
    system_dark = js(cdp, "window.matchMedia('(prefers-color-scheme: dark)').matches")
    expected = "dark" if system_dark else "light"
    record(
        "theme: system mode resolved on initial load",
        theme == expected,
        f"data-theme={theme}, systemDark={system_dark}",
    )

    # Every required route under light / dark / system.
    for route in THEME_ROUTES:
        before = count_script_tag_errors()
        check_theme_mode(cdp, "dark", "dark", route)
        check_theme_mode(cdp, "light", "light", route)
        sys_exp = "dark" if js(cdp, "window.matchMedia('(prefers-color-scheme: dark)').matches") else "light"
        check_theme_mode(cdp, "system", sys_exp, route)
        time.sleep(0.8)
        after = count_script_tag_errors()
        record(
            f"theme: no script-tag error while loading {route}",
            after == before,
            f"scriptTagErrorsDelta={after - before}",
        )

    # Client-side navigation (Next.js Link) must keep the theme applied and
    # must not emit the script-tag warning.
    js(cdp, "localStorage.setItem('theme', 'dark')")
    navigate(cdp, f"{APP_URL}/dashboard")
    wait_for(cdp, "location.pathname !== '/login'")
    theme_before = js(cdp, "document.documentElement.getAttribute('data-theme')")
    js(
        cdp,
        "(function(){"
        "  var a = document.querySelector(\"a[href='/bmrs']\");"
        "  if (a) a.click();"
        "})()",
    )
    time.sleep(1.8)
    path = js(cdp, "location.pathname")
    theme_after = js(cdp, "document.documentElement.getAttribute('data-theme')")
    record(
        "theme: client navigation keeps theme",
        bool(path and path.startswith("/bmrs") and theme_after == theme_before == "dark"),
        f"path={path}, before={theme_before}, after={theme_after}",
    )


def verify_registration_charges(cdp):
    """Full registration-charge flow on the resolved DEMO BMR. The run's own
    charge is disposable: it never receives a payment, so it stays voidable
    and is voided through the UI by cleanup_void_test_charge()."""
    global BASE_PAYABLE, BASE_PAID
    base = f"{APP_URL}/bmrs/{BMR_ID}"

    # Precondition: this run's uniquely-named charge must not exist yet. Rows
    # of previous runs carry their own RUNTIME-VERIFY stamp and cannot
    # collide; unpaid leftovers were already voided during resolution.
    navigate(cdp, base + "?tab=registration-charges")
    wait_for(cdp, "document.body.innerText.indexOf('Registration') >= 0", timeout=25)
    time.sleep(0.8)
    record(
        "precondition: run's charge name is fresh",
        find_row_now(cdp, CHARGE_DESC) is None,
        CHARGE_DESC,
    )

    # 1. BMR page loads without schema-cache error (default overview tab).
    navigate(cdp, base)
    wait_for(cdp, "document.body.innerText.length > 200")
    body = js(cdp, "document.body.innerText")
    record("bmr: page loads without schema-cache error", "schema cache" not in body, f"len={len(body)}")
    record(
        "bmr: overview financial breakdown includes Registration Charges",
        "Registration Charges" in body,
        "",
    )

    # 2. Financial snapshot / ledger tab shows registration charge sections.
    navigate(cdp, base + "?tab=financial")
    time.sleep(1.2)
    body = js(cdp, "document.body.innerText")
    record(
        "bmr: financial snapshot shows Registration charges",
        "Registration charges payable" in body and "Registration charges paid" in body,
        "",
    )
    BASE_PAYABLE, BASE_PAID = financial_snapshot_reg_amounts(cdp)
    record(
        "bmr: financial snapshot parseable",
        BASE_PAYABLE is not None and BASE_PAID is not None,
        f"payable={BASE_PAYABLE}, paid={BASE_PAID}",
    )

    # 3. Registration tab: table loads (empty state acceptable initially).
    navigate(cdp, base + "?tab=registration-charges")
    wait_for(cdp, "document.body.innerText.indexOf('Registration') >= 0")
    try:
        table_ok = wait_for(
            cdp,
            "var b = document.body.innerText.toLowerCase(); "
            "b.indexOf('no registration charges') >= 0 || b.indexOf('charge type') >= 0",
            timeout=20,
        )
    except Exception as exc:
        table_ok = False
        body = js(cdp, "document.body.innerText") or ""
        n_tables = js(cdp, "document.querySelectorAll(String.fromCharCode(116,97,98,108,101)).length")
        idx_empty = body.find("No registration charges")
        print(
            "DEBUG reg-tab body tail:\n"
            f"{body[1300:2600]!r}\n"
            f"tables={n_tables} idx_empty={idx_empty}\n"
            f"exc={exc}",
        )
    body = js(cdp, "document.body.innerText")
    record("bmr: Registration tab loads", "schema cache" not in body, "")
    record(
        "bmr: registration charges table present",
        bool(table_ok),
        f"body[:400]={body[:400]!r} body_len={len(body)}",
    )

    # 4. Add charge: payable 20,000.
    row = add_charge(cdp, "REGISTRATION_FEE", CHARGE_DESC, "20000")
    record(
        "reg-charge: add charge works (20,000 payable)",
        bool(row),
        json.dumps(row["cells"][:6], ensure_ascii=False) if row else "",
    )
    if row:
        amount = reg_amount(row["cells"][1])
        paid = reg_amount(row["cells"][2])
        outstanding = reg_amount(row["cells"][3])
        record(
            "reg-charge: initial payable 20000 / paid 0 / outstanding 20000",
            amount == 20000 and paid == 0 and outstanding == 20000,
            f"{amount}/{paid}/{outstanding}",
        )

    # 5. Details dialog (pre-payment): charge type + BMR + payable/paid/outstanding.
    open_dialog(cdp, CHARGE_DESC, "Details", ready_expr="document.body.innerText.indexOf('CHARGE DETAILS') >= 0")
    details_text = dialog_body(cdp)
    record(
        "reg-charge: details dialog shows type/BMR/payable/paid/outstanding",
        all(
            s in details_text
            for s in ("Registration Fee", BMR_DISPLAY_NAME, "PAYABLE", "20,000", "PAID", "OUTSTANDING")
        ),
        f"len={len(details_text)}",
    )
    close_dialog(cdp)

    # 6. History dialog (pre-payment): create activity present.
    open_dialog(cdp, CHARGE_DESC, "History", ready_expr="document.body.innerText.indexOf('AUDIT HISTORY') >= 0")
    history_text = dialog_body(cdp)
    record(
        "reg-charge: history dialog shows create activity",
        "AUDIT HISTORY" in history_text and "Create" in history_text,
        f"len={len(history_text)}",
    )
    close_dialog(cdp)

    # 7. Edit payable 20000 -> 22000 (legitimate: nothing paid yet).
    click_row_action(cdp, CHARGE_DESC, "Edit")
    wait_for(cdp, "document.getElementById('registration-charge-edit-form') !== null", timeout=10)
    set_input(cdp, "#registration-charge-edit-form input[name=amount]", "edit amount input", "22000")
    set_input(
        cdp,
        "#registration-charge-edit-form input[name=reason]",
        "edit reason input",
        "Runtime verification correction",
    )
    time.sleep(0.3)
    js(
        cdp,
        "Array.from(document.querySelectorAll('button'))"
        ".find(b => b.innerText.trim() === 'Save Changes' && !b.disabled).click()",
    )
    wait_for(cdp, "document.getElementById('registration-charge-edit-form') === null", timeout=20)
    # Wait for the server-component refresh to land before reading the row.
    try:
        wait_for(
            cdp,
            "(function(){"
            "  var rows = Array.from(document.querySelectorAll('table tbody tr'));"
            "  return rows.some(function(r){"
            "    return r.innerText.indexOf('%s') >= 0 && r.innerText.indexOf('22,000') >= 0;"
            "  });"
            "})()" % CHARGE_DESC,
            timeout=15,
        )
    except Exception:
        pass
    row = wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    amount = reg_amount(row["cells"][1])
    paid = reg_amount(row["cells"][2])
    outstanding = reg_amount(row["cells"][3])
    record(
        "reg-charge: after edit payable 22000 / paid 0 / outstanding 22000",
        amount == 22000 and paid == 0 and outstanding == 22000,
        f"{amount}/{paid}/{outstanding}",
    )

    # 8. Ledger consequences: the financial snapshot's registration payable
    #    grew by exactly the edited amount; paid unchanged (nothing was ever
    #    allocated to this run's charge).
    navigate(cdp, base + "?tab=financial")
    time.sleep(1.2)
    payable, paid = financial_snapshot_reg_amounts(cdp)
    record(
        "bmr: snapshot payable grew by exactly 22,000 after edit; paid unchanged",
        payable is not None
        and BASE_PAYABLE is not None
        and abs(payable - (BASE_PAYABLE + 22000)) < 0.01
        and paid is not None
        and BASE_PAID is not None
        and abs(paid - BASE_PAID) < 0.01,
        f"payable={payable} (base {BASE_PAYABLE}), paid={paid} (base {BASE_PAID})",
    )

    # 9. History dialog shows create + edit activity (with the edit reason).
    navigate(cdp, base + "?tab=registration-charges")
    wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    open_dialog(cdp, CHARGE_DESC, "History", ready_expr="document.body.innerText.indexOf('AUDIT HISTORY') >= 0")
    time.sleep(0.6)
    history_text = dialog_body(cdp)
    history_ok = (
        "AUDIT HISTORY" in history_text
        and "Create" in history_text
        and "Update" in history_text
        and "Runtime verification correction" in history_text
    )
    record(
        "reg-charge: history shows create + edit activity",
        history_ok,
        f"len={len(history_text)}",
    )
    close_dialog(cdp)

    # 10. Overview: financial breakdown shows all five sections and the
    #     registration category exactly once (amount correctness is asserted
    #     against the ledger baseline in 8 and after cleanup).
    navigate(cdp, base)
    wait_for(cdp, "document.body.innerText.indexOf('Financial breakdown') >= 0", timeout=15)
    overview = dialog_body(cdp)
    idx = overview.index("Financial breakdown")
    seg = overview[idx : idx + 700].replace("\n", " | ")
    section_labels_ok = all(
        s in seg
        for s in ("Booking Money", "Installments", "Development Charges", "Registration Charges", "Total")
    )
    record(
        "bmr: financial breakdown shows all sections",
        section_labels_ok,
        seg[:220],
    )
    record(
        "bmr: registration amount counted exactly once in breakdown",
        seg.count("Registration Charges") == 1,
        f"regLabelCount={seg.count('Registration Charges')}",
    )

    return True


def verify_global_page(cdp):
    """Global /financial/registration-charges page: load, search, status
    filter, details, edit, void rules. The run's charge is uniquely named, so
    rows of previous runs cannot interfere; the void/business-rule checks run
    against an EXISTING partially-paid DEMO charge (read-only)."""
    global PAYMENT_PATH
    page_url = f"{APP_URL}/financial/registration-charges"

    # 11. Page loads and shows the run's charge (BMR column present).
    navigate(cdp, page_url)
    wait_for(cdp, "document.body.innerText.indexOf('Registration Charges') >= 0", timeout=20)
    time.sleep(0.8)
    body = dialog_body(cdp)
    record(
        "global: registration charges page loads",
        "schema cache" not in body and "CHARGE TYPE" in body,
        "",
    )
    row = wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    cells = row["cells"]
    g_amount = reg_amount(cells[3]) if len(cells) > 3 else None
    g_paid = reg_amount(cells[4]) if len(cells) > 4 else None
    g_out = reg_amount(cells[5]) if len(cells) > 5 else None
    record(
        "global: run's charge appears with BMR + amounts",
        bool(cells)
        and BMR_DISPLAY_NAME in cells[1]
        and g_amount == 22000
        and g_paid == 0
        and g_out == 22000,
        json.dumps(cells, ensure_ascii=False)[:300],
    )

    # 12. Search works (the app searches by BMR number / customer name).
    query = quote(BMR_NUMBER or BMR_DISPLAY_NAME or "")
    navigate(cdp, page_url + "?q=" + query)
    wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    record("global: search by BMR number finds the run's charge", True, f"q={query}")
    navigate(cdp, page_url + "?q=zzz-no-such-charge")
    wait_for(
        cdp,
        "document.body.innerText.indexOf('No matching registration charges') >= 0",
        timeout=15,
    )
    record("global: search misses unknown text (empty state)", True, "")

    # 13. Status filter: ACTIVE includes the run's charge; CANCELLED hides it.
    navigate(cdp, page_url + "?status=ACTIVE")
    wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    record("global: status=ACTIVE shows the charge", True, "")
    navigate(cdp, page_url + "?status=CANCELLED")
    time.sleep(1.2)
    record(
        "global: status=CANCELLED hides the active charge",
        find_row_now(cdp, CHARGE_DESC) is None,
        "",
    )

    # 14. Details opens from the global page for the run's charge.
    navigate(cdp, page_url + "?status=ACTIVE")
    wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    open_dialog(cdp, CHARGE_DESC, "Details", ready_expr="document.body.innerText.indexOf('PAYABLE') >= 0")
    time.sleep(0.6)
    details_text = dialog_body(cdp)
    record(
        "global: details shows type/BMR/payable/paid/outstanding",
        all(
            s in details_text
            for s in ("Registration Fee", BMR_DISPLAY_NAME, "PAYABLE", "22,000", "PAID", "OUTSTANDING")
        ),
        f"len={len(details_text)}",
    )
    close_dialog(cdp)

    # 15. Edit opens from the global page pre-filled with the ledger amount.
    click_row_action(cdp, CHARGE_DESC, "Edit")
    wait_for(cdp, "document.getElementById('registration-charge-edit-form') !== null", timeout=10)
    amount_value = js(
        cdp,
        "(function(){ var i = document.querySelector('#registration-charge-edit-form input[name=amount]');"
        " return i ? i.value : null; })()",
    )
    record(
        "global: edit form pre-fills amount 22000",
        amount_value in ("22000.00", "22000"),
        f"amount={amount_value}",
    )
    close_dialog(cdp)

    # 16. Payment-state + void rules on an EXISTING partially-paid DEMO    #     charge — read-only: pill state, void disabled, and the below-paid
    #     edit rejection (the edit is NEVER saved).
    if PAID_DEMO:
        row = wait_for(cdp, FIND_ROW2 % (PAID_DEMO["desc"], PAID_DEMO["bmr_name"]), timeout=15)
        partial_pill = any("Partially paid" in c for c in row["cells"])
        record(
            "global: DEMO charge shows its partial payment state",
            partial_pill,
            json.dumps(row["cells"], ensure_ascii=False)[:220],
        )
        void_action = next((a for a in row["actions"] if a["label"] == "Void"), None)
        record(
            "global: void disabled for charge with payments",
            bool(void_action and void_action["disabled"]),
            json.dumps(void_action),
        )

        open_dialog(
            cdp,
            PAID_DEMO["desc"],
            "Details",
            ready_expr="document.body.innerText.indexOf('PAYABLE') >= 0",
            require=PAID_DEMO["bmr_name"],
        )
        time.sleep(0.6)
        demo_details = dialog_body(cdp)
        payment_hrefs = js(
            cdp,
            "(function(){"
            "  var links = Array.from("
            "document.querySelectorAll('a[href^=\"/financial/payments/\"]'));"
            "  return JSON.stringify("
            "links.map(function(a){ return a.getAttribute('href'); }));"
            "})()",
        )
        try:
            payment_hrefs = json.loads(payment_hrefs or "[]")
        except ValueError:
            payment_hrefs = []
        PAYMENT_PATH = payment_hrefs[0] if payment_hrefs else None
        amounts_ok = True
        for value in (PAID_DEMO["amount"], PAID_DEMO["paid"]):
            if value is None:
                continue
            if f"{int(value):,}" not in demo_details:
                amounts_ok = False
        record(
            "global: DEMO charge details show payment history + amounts",
            "PAYMENT HISTORY" in demo_details and amounts_ok,
            f"paymentLinks={payment_hrefs}",
        )
        close_dialog(cdp)

        # The Details dialog's PAYMENT HISTORY can list every payment of the
        # BMR, not only the one carrying this charge's REG_CHARGE allocation —
        # so the payment used for the read-only allocation checks is resolved
        # from the rendered payment pages themselves (the first payment whose
        # allocation table shows a 'Reg Charge' row for the charge's paid
        # amount). Still entirely browser-observed, still read-only.
        if payment_hrefs:
            paid_label = None
            if PAID_DEMO.get("paid") is not None:
                paid_label = f"{int(PAID_DEMO['paid']):,}"
            for href in payment_hrefs:
                navigate(cdp, APP_URL + href)
                wait_for(cdp, "document.body.innerText.length > 100")
                body = dialog_body(cdp)
                region = (body[body.index("Allocation breakdown"):]
                          if "Allocation breakdown" in body else body)
                if "Reg Charge" in region and (
                        paid_label is None or paid_label in region):
                    PAYMENT_PATH = href
                    break
            # Back to the global list: the following below-paid edit-rejection
            # check operates on this page's rows.
            navigate(cdp, f"{APP_URL}/financial/registration-charges")
            wait_for(cdp, "document.body.innerText.indexOf('Registration Charges') >= 0", timeout=20)


        # Below-paid rejection on the DEMO charge (amount < paid is refused).
        click_row_action(cdp, PAID_DEMO["desc"], "Edit", require=PAID_DEMO["bmr_name"])
        wait_for(cdp, "document.getElementById('registration-charge-edit-form') !== null", timeout=10)
        below = str(int(PAID_DEMO["paid"]) - 1000)
        set_input(cdp, "#registration-charge-edit-form input[name=amount]", "edit amount input", below)
        time.sleep(0.4)
        edit_body = dialog_body(cdp)
        save_disabled = js(
            cdp,
            "(function(){ var b = Array.from(document.querySelectorAll('button'))"
            ".find(b => b.innerText.trim() === 'Save Changes'); return b ? b.disabled : null; })()",
        )
        rejected_ui = "below the already-paid amount" in edit_body or "cannot silently drop below" in edit_body
        record(
            "global: DEMO charge edit below paid amount rejected (not saved)",
            bool(save_disabled) and rejected_ui,
            f"below={below}, saveDisabled={save_disabled}, warning={rejected_ui}",
        )
        close_dialog(cdp)
        navigate(cdp, page_url)
        row = wait_for(cdp, FIND_ROW2 % (PAID_DEMO["desc"], PAID_DEMO["bmr_name"]), timeout=15)
        unchanged = (
            reg_amount(row["cells"][3]) == PAID_DEMO["amount"]
            and reg_amount(row["cells"][4]) == PAID_DEMO["paid"]
            and reg_amount(row["cells"][5]) == PAID_DEMO["outstanding"]
        )
        record(
            "global: DEMO charge untouched by the rejected edit",
            unchanged,
            f"{reg_amount(row['cells'][3])}/{reg_amount(row['cells'][4])}/{reg_amount(row['cells'][5])}",
        )
    else:
        record("global: partially-paid DEMO charge checks", False, "no partially-paid DEMO charge found")


def verify_payment_displays(cdp):
    """Read-only payment-integration checks against the EXISTING DEMO payment
    that carries the partially-paid DEMO charge's REG_CHARGE allocation. The
    current application records payments through a wizard without REG_CHARGE
    allocation targets, and recording or refunding anything against DEMO data
    would mutate legitimate DEMO financial history — so these checks only
    verify what the application displays about the existing allocation."""
    if not PAID_DEMO or not PAYMENT_PATH:
        record("payment: DEMO REG_CHARGE allocation display checks", False, "no DEMO payment path resolved")
        return

    # 17. Payment detail shows the REG_CHARGE allocation (Type column renders
    #     titleCase('REG_CHARGE') = 'Reg Charge') with exactly the amount the
    #     charge reports as paid.
    navigate(cdp, APP_URL + PAYMENT_PATH)
    wait_for(cdp, "document.body.innerText.length > 100")
    pay_body = dialog_body(cdp)
    region = pay_body[pay_body.index("Allocation breakdown"):] if "Allocation breakdown" in pay_body else pay_body
    amount_ok = True
    if PAID_DEMO.get("paid") is not None:
        amount_ok = f"{int(PAID_DEMO['paid']):,}" in region
    record(
        "payment: detail shows the DEMO REG_CHARGE allocation",
        "Reg Charge" in region and amount_ok,
        f"regCharge={'Reg Charge' in region}, amountMatch={amount_ok}",
    )

    # 18. Payment edit page renders for that payment (display only — never saved).
    navigate(cdp, APP_URL + PAYMENT_PATH + "/edit")
    wait_for(cdp, "document.body.innerText.indexOf('Edit Payment') >= 0", timeout=20)
    record("payment: edit page renders for the DEMO payment", True, PAYMENT_PATH)

    # 19. Refund wizard lists the REG_CHARGE allocation as refundable, or the
    #     page fails closed with a stated reason (display only — no refund is
    #     ever issued against DEMO data). REG_CHARGE is the wizard's fallback
    #     target label ("Payment allocation (Reg Charge)"), while the
    #     loadPayment pre-guard (mirroring the refund_payment RPC) renders no
    #     wizard at all for an ineligible payment/BMR: an ACTIVE payment whose
    #     BMR is COMPLETED (the canonical DEMO case) instead renders the
    #     "Refund unavailable" panel naming the rule that blocks it. Both
    #     outcomes are asserted — the render marker is the wizard's own
    #     "Review refund" control, never a word that also appears in the page
    #     subtitle/chrome.
    payment_id = PAYMENT_PATH.rstrip("/").rsplit("/", 1)[-1]
    navigate(cdp, f"{APP_URL}/financial/refunds/new?payment={payment_id}")
    wait_for(cdp, "document.body.innerText.indexOf('Issue Refund') >= 0", timeout=20)
    time.sleep(0.8)
    refund_body = dialog_body(cdp)
    wizard_rendered = ("Review refund" in refund_body
                       and "Refund unavailable" not in refund_body)
    wizard_lists_reg_charge = "Reg Charge" in refund_body
    refused_with_reason = (
        "Refund unavailable" in refund_body
        and ("refunds can only be issued against ACTIVE payments" in refund_body
             or "refunds are unavailable while the BMR is not active" in refund_body)
    )
    record(
        "refund: DEMO REG_CHARGE allocation handled correctly (wizard target, "
        "or stated fail-closed rule; nothing submitted)",
        wizard_lists_reg_charge if wizard_rendered else refused_with_reason,
        ("wizard listed the REG_CHARGE target" if wizard_rendered
         else "no wizard rendered; page failed closed with the stated rule"
              if refused_with_reason
              else "neither a refund wizard nor a stated ineligibility reason "
                   "was rendered — refund UI is in an unexpected state"),
    )


def cleanup_void_test_charge(cdp):
    """End-of-run cleanup through the legitimate application path.

    The run's charge never received a payment, so the business rules allow
    voiding it: the Void row action is enabled and void_registration_charge
    accepts it. Voiding is a soft cancel — charges are NEVER deleted
    (trg_registration_charges_no_delete) — so the row remains as a clearly
    marked, inert RUNTIME-VERIFY artifact that later runs ignore."""
    base = f"{APP_URL}/bmrs/{BMR_ID}"
    navigate(cdp, base + "?tab=registration-charges")
    row = wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    amount = reg_amount(row["cells"][1])
    paid = reg_amount(row["cells"][2])
    outstanding = reg_amount(row["cells"][3])
    record(
        "cleanup: run's charge still 22000 / 0 / 22000 before void",
        amount == 22000 and paid == 0 and outstanding == 22000,
        f"{amount}/{paid}/{outstanding}",
    )
    void_action = next((a for a in row["actions"] if a["label"] == "Void"), None)
    record(
        "cleanup: void enabled for the unpaid run charge",
        bool(void_action and not void_action["disabled"]),
        json.dumps(void_action),
    )
    voided = void_charge_via_ui(cdp, CHARGE_DESC, "Runtime verification cleanup")
    body = dialog_body(cdp)
    record(
        "cleanup: run's charge voided (never deleted)",
        voided and "Voided" in body and CHARGE_DESC in body,
        "",
    )
    open_dialog(cdp, CHARGE_DESC, "History", ready_expr="document.body.innerText.indexOf('AUDIT HISTORY') >= 0")
    time.sleep(0.6)
    history_text = dialog_body(cdp)
    record(
        "cleanup: voided charge history remains available",
        "AUDIT HISTORY" in history_text and "voided" in history_text.lower(),
        f"len={len(history_text)}",
    )
    close_dialog(cdp)

    # The ledger is restored: the voided charge drops out of the registration
    # payable/paid totals, back to the pre-run baseline.
    navigate(cdp, base + "?tab=financial")
    time.sleep(1.2)
    payable, paid = financial_snapshot_reg_amounts(cdp)
    record(
        "cleanup: ledger restored to baseline after void",
        payable is not None
        and BASE_PAYABLE is not None
        and abs(payable - BASE_PAYABLE) < 0.01
        and paid is not None
        and BASE_PAID is not None
        and abs(paid - BASE_PAID) < 0.01,
        f"payable={payable} (base {BASE_PAYABLE}), paid={paid} (base {BASE_PAID})",
    )


def main():
    proc = launch_chrome()
    cdp = None
    try:
        cdp = CDP(get_page_ws())
        cdp.send("Page.enable")
        cdp.send("Runtime.enable")
        cdp.send("Log.enable")
        login(cdp)
        resolve_demo_targets(cdp)
        verify_theme(cdp)
        verify_registration_charges(cdp)
        verify_global_page(cdp)
        verify_payment_displays(cdp)
        cleanup_void_test_charge(cdp)
        record(
            "console: no schema-cache / PGRST / script-tag errors",
            len(console_errors) == 0,
            f"{len(console_errors)} suspect entries",
        )
    except Exception as exc:
        record("runtime: unhandled harness exception", False, f"{type(exc).__name__}: {exc}")
    finally:
        if cdp:
            try:
                cdp.close()
            except Exception:
                pass
        proc.terminate()
        shutil.rmtree(USER_DATA_DIR, ignore_errors=True)

    failed = [r for r in results if not r[1]]
    print(flush=True)
    print(
        f"TOTAL: {len(results)}, PASS: {len(results) - len(failed)}, FAIL: {len(failed)}",
        flush=True,
    )
    for name, _, detail in failed:
        print(f"  FAILED: {name} — {detail}", flush=True)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
