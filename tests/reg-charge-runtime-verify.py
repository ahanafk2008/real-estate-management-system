"""Runtime verification for Registration Charges + theme inline script (CDP).

Drives a headless Chrome over the DevTools Protocol against the local dev
server (same harness family as tests/financial-module-verify.py and
tests/alloc-ux-verify.py). Every `record(...)` reflects a browser-observed
condition — no DB queries are used to fabricate UI results.

Verifies, end to end:

  * BMR detail page (no schema-cache error), Registration tab, add charge,
    Details dialog (charge type / BMR / payable / paid / outstanding /
    allocation info), History dialog (create/edit/void activity), edit with
    below-paid rejection (22,000 -> 10,000 refused), void business rules
    (unpaid can be voided / soft-cancelled / history kept; paid cannot)
  * Payment integration: REG_CHARGE as allocation target (20,000 payable,
    15,000 paid, 5,000 outstanding), payment unchanged by later charge
    edits, edit payable 20,000 -> 22,000 (22,000 / 15,000 / 7,000)
  * Global /financial/registration-charges: load, search, status filter,
    Details, Edit, Void business rules
  * Payment + refund integration: REG_CHARGE displayed in payment create /
    edit / detail and refund creation / detail
  * Theme: light / dark / system on /bmrs/[id], /financial/registration-charges
    and /settings plus client navigation, and the absence of
    "Encountered a script tag while rendering React component"
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time

import requests
import websocket

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9227
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-reg-charge-verify")
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"
BMR_ID = "1b7f409e-f2d9-47ef-a08b-481b4efd15d6"  # BMR 100, ACTIVE
CHARGE_DESC = "Runtime verification fee"
THEME_ROUTES = [
    f"/bmrs/{BMR_ID}",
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


def click_row_action(cdp, needle, label):
    js(
        cdp,
        "(function(){"
        "  var r = Array.from(document.querySelectorAll('table tbody tr'))"
        "    .find(function(r){ return r.innerText.indexOf('%s') >= 0; });"
        "  if (!r) return;"
        "  var b = Array.from(r.querySelectorAll('button'))"
        "    .find(function(b){ return b.innerText.trim() === '%s'; });"
        "  if (b) b.click();"
        "})()" % (needle, label),
    )


def login(cdp):
    navigate(cdp, f"{APP_URL}/login")
    wait_for(cdp, "document.getElementById('email') !== null", timeout=30)
    wait_for(cdp, "document.getElementById('password') !== null", timeout=10)
    record("login: page loaded with email + password inputs", True, "path=/login")
    set_input(cdp, "#email", "email input", EMAIL)
    set_input(cdp, "#password", "password input", PASSWORD)
    js(cdp, "document.querySelector('form').requestSubmit()")
    wait_for(cdp, "location.pathname !== '/login'", timeout=30)


def add_charge(cdp, charge_type_value, description, amount):
    wait_for(
        cdp,
        "Array.from(document.querySelectorAll('button')).some(b => b.innerText.trim() === 'Add charge')",
        timeout=20,
    )
    js(cdp, "Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Add charge').click()")
    wait_for(cdp, "document.getElementById('registration-charge-form') !== null", timeout=10)
    set_select(cdp, "#registration-charge-form select[name=chargeType]", "charge type select", charge_type_value)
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


def open_dialog(cdp, needle, label, ready_expr=None, timeout=12):
    """Open a row-action dialog and wait for it to be present and ready."""
    click_row_action(cdp, needle, label)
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
    """Full registration-charge flow on the BMR. Returns the payment path, or
    an empty string when the payment could not be recorded, or None when the
    tab was not clean (precondition failure)."""
    base = f"{APP_URL}/bmrs/{BMR_ID}"
    payment_path = ""

    # Precondition: a leftover 'Runtime verification fee' from a previous run
    # would invalidate every absolute amount check below (its paid/outstanding
    # state would already reflect history). Fail honestly instead of re-using it.
    navigate(cdp, base + "?tab=registration-charges")
    wait_for(cdp, "document.body.innerText.indexOf('Registration') >= 0", timeout=25)
    time.sleep(0.8)
    if find_row_now(cdp, CHARGE_DESC):
        record(
            "precondition: registration tab clean",
            False,
            f"'{CHARGE_DESC}' already exists — clean it up before re-running",
        )
        return None
    record("precondition: registration tab clean", True, "no leftover test charge")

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
            for s in ("Registration Fee", "BMR 100", "PAYABLE", "20,000", "PAID", "OUTSTANDING")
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

    # 7. Payment integration: REG_CHARGE selectable as allocation target.
    # The record wizard is a 4-step flow (payment information -> method
    # details -> allocation -> review); the REG_CHARGE target list only
    # renders on the Allocation step, so enter the amount and advance two
    # steps before asserting the target.
    navigate(cdp, f"{APP_URL}/financial/payments/new?bmr={BMR_ID}")
    wait_for(cdp, "document.body.innerText.indexOf('Record Payment') >= 0", timeout=25)
    set_input(cdp, "main input[type=number]", "payment amount input", "15000")
    time.sleep(0.4)
    js(cdp, "Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Continue').click()")
    time.sleep(0.8)
    js(cdp, "Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Continue').click()")
    time.sleep(0.8)
    try:
        wait_for(
            cdp,
            "document.querySelector(\"input[aria-label^='Allocate to Registration Fee']\") !== null",
            timeout=10,
        )
        alloc_step_ok = True
    except Exception:
        alloc_step_ok = False
    record("payment: allocation step reached", alloc_step_ok, "")
    if alloc_step_ok:
        wait_for(cdp, "document.body.innerText.indexOf('Registration Fee') >= 0", timeout=10)
    target_info = js(
        cdp,
        "(function(){"
        "  var cb = document.querySelector(\"input[aria-label^='Allocate to Registration Fee']\");"
        "  if (!cb) return null;"
        "  var box = cb.parentElement.parentElement;"
        "  return { found: true, label: box.innerText.replace(/\\n/g, ' | ').slice(0, 160) };"
        "})()",
    )
    record(
        "payment: REG_CHARGE selectable as allocation target",
        bool(target_info),
        json.dumps(target_info, ensure_ascii=False) if target_info else "",
    )
    if alloc_step_ok:
        js(
            cdp,
            "(function(){"
            "  var cb = document.querySelector(\"input[aria-label^='Allocate to Registration Fee']\");"
            "  if (cb) cb.click();"
            "})()",
        )
        time.sleep(0.6)
        alloc_val = js(
            cdp,
            "(function(){"
            "  var i = document.querySelector(\"input[aria-label^='Amount for Registration Fee']\");"
            "  return i ? i.value : null;"
            "})()",
        )
        record(
            "payment: partial allocation auto-filled to 15000",
            alloc_val == "15000",
            f"input={alloc_val}",
        )
        js(cdp, "Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Continue').click()")
        time.sleep(0.8)
        js(
            cdp,
            "Array.from(document.querySelectorAll('button'))"
            ".find(b => b.innerText.trim() === 'Record Payment').click()",
        )
    if alloc_step_ok:
        wait_for(cdp, "location.pathname.indexOf('/financial/payments/new') < 0", timeout=30)
    payment_path = js(cdp, "location.pathname")
    record(
        "payment: recorded via wizard",
        bool(payment_path and payment_path.startswith("/financial/payments/")),
        payment_path or "",
    )

    # 8. Payment detail shows the recorded 15,000 REG_CHARGE allocation.
    if payment_path:
        navigate(cdp, APP_URL + payment_path)
        wait_for(cdp, "document.body.innerText.length > 100")
        pay_body = dialog_body(cdp)
        region = pay_body[pay_body.index("Allocation breakdown"):] if "Allocation breakdown" in pay_body else pay_body
        record(
            "payment: detail shows REG_CHARGE allocation of 15,000",
            "15,000" in region and "Registration Fee" in region,
            f"region_len={len(region)}",
        )
    else:
        record("payment: detail shows REG_CHARGE allocation of 15,000", False, "no payment path")

    # 9. Ledger consequences after the partial payment.
    navigate(cdp, base + "?tab=registration-charges")
    row = wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    amount = reg_amount(row["cells"][1])
    paid = reg_amount(row["cells"][2])
    outstanding = reg_amount(row["cells"][3])
    record(
        "reg-charge: after payment payable 20000 / paid 15000 / outstanding 5000",
        amount == 20000 and paid == 15000 and outstanding == 5000,
        f"{amount}/{paid}/{outstanding}",
    )

    # 10. Void must be blocked for a charge with recorded payments.
    void_action = next((a for a in row["actions"] if a["label"] == "Void"), None)
    record(
        "reg-charge: void disabled for charge with payments",
        bool(void_action and void_action["disabled"]),
        json.dumps(void_action),
    )

    # 11. Edit payable 20000 -> 22000.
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
    row = wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    amount = reg_amount(row["cells"][1])
    paid = reg_amount(row["cells"][2])
    outstanding = reg_amount(row["cells"][3])
    record(
        "reg-charge: after edit payable 22000 / paid 15000 / outstanding 7000",
        amount == 22000 and paid == 15000 and outstanding == 7000,
        f"{amount}/{paid}/{outstanding}",
    )

    # 12. The payment itself was NOT modified by the charge edit.
    if payment_path:
        navigate(cdp, APP_URL + payment_path)
        wait_for(cdp, "document.body.innerText.length > 100")
        pay_body = dialog_body(cdp)
        has_15000 = "15,000" in pay_body
        has_22000 = "22,000" in pay_body
        record(
            "payment: detail still 15,000 (not modified by the charge edit)",
            has_15000 and not has_22000,
            f"has15000={has_15000}, has22000={has_22000}",
        )

    # 13. Invalid edit: 22000 -> 10000 must be rejected (below the 15,000 paid).
    navigate(cdp, base + "?tab=registration-charges")
    wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    click_row_action(cdp, CHARGE_DESC, "Edit")
    wait_for(cdp, "document.getElementById('registration-charge-edit-form') !== null", timeout=10)
    set_input(cdp, "#registration-charge-edit-form input[name=amount]", "edit amount input", "10000")
    time.sleep(0.4)
    edit_body = dialog_body(cdp)
    save_disabled = js(
        cdp,
        "(function(){ var b = Array.from(document.querySelectorAll('button'))"
        ".find(b => b.innerText.trim() === 'Save Changes'); return b ? b.disabled : null; })()",
    )
    rejected_ui = "below the already-paid amount" in edit_body or "cannot silently drop below" in edit_body
    record(
        "reg-charge: invalid edit 10000 rejected (below 15000 paid)",
        bool(save_disabled) and rejected_ui,
        f"saveDisabled={save_disabled}, warning={rejected_ui}",
    )
    close_dialog(cdp)
    row = wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    amount = reg_amount(row["cells"][1])
    paid = reg_amount(row["cells"][2])
    outstanding = reg_amount(row["cells"][3])
    record(
        "reg-charge: charge unchanged after rejected edit (22000/15000/7000)",
        amount == 22000 and paid == 15000 and outstanding == 7000,
        f"{amount}/{paid}/{outstanding}",
    )

    # 14. Details dialog shows the full financial picture incl. allocations.
    open_dialog(cdp, CHARGE_DESC, "Details", ready_expr="document.body.innerText.indexOf('PAID') >= 0")
    time.sleep(0.6)
    details_text = dialog_body(cdp)
    details_ok = all(
        s in details_text
        for s in (
            "Registration Fee",
            "BMR 100",
            "PAYABLE",
            "22,000",
            "PAID",
            "15,000",
            "OUTSTANDING",
            "7,000",
            "PAYMENT HISTORY",
            "Runtime verification fee",
        )
    )
    record(
        "reg-charge: details dialog shows type/BMR/payable/paid/outstanding/allocations",
        details_ok,
        f"len={len(details_text)}",
    )
    close_dialog(cdp)

    # 15. History dialog shows create + edit activity (with the edit reason).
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

    # 16. Void an unpaid charge (soft cancel; row + history remain).
    add_charge(cdp, "OTHER", "Void test charge", "1000")
    click_row_action(cdp, "Void test charge", "Void")
    wait_for(cdp, "document.getElementById('registration-charge-void-form') !== null", timeout=10)
    set_input(
        cdp,
        "#registration-charge-void-form input[name=reason]",
        "void reason input",
        "Duplicate entry (verification)",
    )
    time.sleep(0.3)
    js(
        cdp,
        "Array.from(document.querySelectorAll('button'))"
        ".find(b => b.innerText.trim() === 'Void Charge' && !b.disabled).click()",
    )
    wait_for(cdp, "document.getElementById('registration-charge-void-form') === null", timeout=20)
    time.sleep(1.0)
    body = dialog_body(cdp)
    record(
        "reg-charge: unpaid charge voided (never deleted)",
        "Voided" in body and "Void test charge" in body,
        "",
    )
    open_dialog(cdp, "Void test charge", "History", ready_expr="document.body.innerText.indexOf('AUDIT HISTORY') >= 0")
    void_history = dialog_body(cdp)
    record(
        "reg-charge: voided charge history remains available",
        "Voided" in void_history,
        f"len={len(void_history)}",
    )
    close_dialog(cdp)

    # 17. Overview: financial breakdown shows all five sections and the
    #     updated registration amounts (voided charges excluded from the ledger).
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
    reg_once = seg.count("Registration Charges") == 1
    record(
        "bmr: registration amount counted exactly once in breakdown",
        reg_once and "22,000" in seg and "15,000" in seg,
        f"regLabelCount={seg.count('Registration Charges')}, seg={seg[:200]}",
    )

    return payment_path


def verify_global_page(cdp):
    """Global /financial/registration-charges page: load, search, status
    filter, details, edit, void rules."""
    page_url = f"{APP_URL}/financial/registration-charges"

    # 18. Page loads and shows the test charge (BMR column present).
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
        "global: test charge appears with BMR + amounts",
        bool(cells)
        and "BMR 100" in cells[1]
        and g_amount == 22000
        and g_paid == 15000
        and g_out == 7000,
        json.dumps(cells, ensure_ascii=False)[:300],
    )

    # 19. Search works (query param path).
    navigate(cdp, page_url + "?q=Runtime+verification+fee")
    wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    record("global: search finds the test charge", True, "q=Runtime+verification+fee")
    navigate(cdp, page_url + "?q=zzz-no-such-charge")
    wait_for(cdp, "document.body.innerText.indexOf('No matching registration charges') >= 0", timeout=15)
    record("global: search misses unknown text (empty state)", True, "")

    # 20. Status filter: ACTIVE includes it; CANCELLED excludes it.
    navigate(cdp, page_url + "?status=ACTIVE")
    wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    record("global: status=ACTIVE shows the charge", True, "")
    navigate(cdp, page_url + "?status=CANCELLED")
    time.sleep(1.2)
    absent = find_row_now(cdp, CHARGE_DESC) is None
    record("global: status=CANCELLED hides the active charge", absent, "")

    # 21. Details opens from the global page.
    navigate(cdp, page_url + "?status=ACTIVE")
    wait_for(cdp, FIND_ROW % CHARGE_DESC, timeout=15)
    open_dialog(cdp, CHARGE_DESC, "Details", ready_expr="document.body.innerText.indexOf('PAYABLE') >= 0")
    time.sleep(0.6)
    text = dialog_body(cdp)
    record(
        "global: details shows 22000/15000/7000",
        "22,000" in text and "15,000" in text and "7,000" in text,
        "",
    )
    close_dialog(cdp)

    # 22. Edit opens from the global page with the authoritative amount.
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

    # 23. Void business rule on the global page: disabled for a paid charge.
    row = find_row_now(cdp, CHARGE_DESC)
    void_action = next((a for a in row["actions"] if a["label"] == "Void"), None)
    record(
        "global: void disabled for charge with payments",
        bool(void_action and void_action["disabled"]),
        json.dumps(void_action),
    )


def verify_payment_integration(cdp, payment_path):
    """Payment edit + refund creation/detail display of REG_CHARGE."""
    if not payment_path:
        record("integration: payment path available", False, "no payment recorded")
        return
    m = re.search(r"/financial/payments/([0-9a-f-]{36})", payment_path)
    if not m:
        record("integration: payment path parseable", False, payment_path)
        return
    payment_id = m.group(1)

    # 24. Payment edit: REG_CHARGE target is displayed with its 15,000.
    navigate(cdp, f"{APP_URL}/financial/payments/{payment_id}/edit")
    wait_for(cdp, "document.body.innerText.indexOf('Edit Payment') >= 0", timeout=20)
    edit_body = dialog_body(cdp)
    has_target = js(
        cdp,
        "(function(){ var cb = document.querySelector(\"input[aria-label^='Amount for Registration Fee']\");"
        " return cb ? true : false; })()",
    )
    record(
        "integration: payment edit shows REG_CHARGE target + 15,000",
        bool(has_target) and "Registration Fee" in edit_body and "15,000" in edit_body,
        f"target={has_target}, bodyLen={len(edit_body)}",
    )

    # 25. Refund creation: the REG_CHARGE allocation is a refundable item.
    navigate(cdp, f"{APP_URL}/financial/refunds/new?payment={payment_id}")
    wait_for(cdp, "document.body.innerText.indexOf('Issue Refund') >= 0", timeout=20)
    time.sleep(0.8)
    refund_body = dialog_body(cdp)
    cb_info = js(
        cdp,
        "(function(){"
        "  var labels = Array.from(document.querySelectorAll('label'));"
        "  var target = labels.find(function(l){ return l.innerText.indexOf('Registration Fee') >= 0; });"
        "  if (!target) return null;"
        "  return { found: true, text: target.innerText.replace(/\\n/g, ' | ').slice(0, 160) };"
        "})()",
    )
    record(
        "integration: refund creation shows REG_CHARGE allocation",
        bool(cb_info) and "15,000" in refund_body,
        json.dumps(cb_info, ensure_ascii=False) if cb_info else "",
    )

    # 26. Create the refund and verify the refund detail page.
    if not cb_info:
        record("integration: refund created + detail shows REG_CHARGE reversal", False, "no refundable target")
        return
    js(
        cdp,
        "(function(){"
        "  var labels = Array.from(document.querySelectorAll('label'));"
        "  var target = labels.find(function(l){ return l.innerText.indexOf('Registration Fee') >= 0; });"
        "  if (!target) return false;"
        "  var c = target.querySelector('input[type=checkbox]');"
        "  if (!c) return false; c.click(); return true;"
        "})()",
    )
    time.sleep(0.5)
    set_textarea(cdp, "textarea", "refund reason textarea", "Runtime verification refund")
    js(
        cdp,
        "(function(){"
        "  var sels = Array.from(document.querySelectorAll('select'));"
        "  var appr = sels.find(function(s){"
        "    return !Array.from(s.options).some(function(o){ return o.text === 'Cash'; });"
        "  });"
        "  if (!appr) return false;"
        "  var o = Array.from(appr.options).find(function(o){ return o.value !== ''; });"
        "  if (!o) return false;"
        "  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(appr, o.value);"
        "  appr.dispatchEvent(new Event('change', { bubbles: true }));"
        "  return true;"
        "})()",
    )
    time.sleep(0.4)
    review_ok = click_button(cdp, "Review refund")
    time.sleep(0.6)
    confirm_ok = False
    if review_ok:
        try:
            wait_for(cdp, "document.body.innerText.indexOf('Issue this refund?') >= 0", timeout=10)
            confirm_ok = True
        except Exception:
            confirm_ok = False
    if confirm_ok and click_button(cdp, "Issue refund"):
        try:
            wait_for(cdp, "location.pathname.indexOf('/financial/refunds/') >= 0", timeout=30)
        except Exception:
            pass
    time.sleep(1.2)
    refund_path = js(cdp, "location.pathname")
    if refund_path and refund_path.startswith("/financial/refunds/"):
        navigate(cdp, APP_URL + refund_path)
        wait_for(cdp, "document.body.innerText.indexOf('Allocations reversed') >= 0", timeout=15)
        detail_body = dialog_body(cdp)
        record(
            "integration: refund created + detail shows REG_CHARGE reversal",
            "Registration Fee" in detail_body and "15,000" in detail_body,
            refund_path,
        )
    else:
        record(
            "integration: refund created + detail shows REG_CHARGE reversal",
            False,
            f"not redirected; path={refund_path or ''}, review={review_ok}, confirm={confirm_ok}",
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
        verify_theme(cdp)
        payment_path = verify_registration_charges(cdp)
        if payment_path is not None:
            verify_global_page(cdp)
            verify_payment_integration(cdp, payment_path)
        else:
            record("runtime: global + integration sections", False, "skipped — precondition failure")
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
