"""Runtime verification for /settings/notifications + notification bell (CDP).

Drives a headless Chrome over the DevTools Protocol against the local dev
server (same harness family as tests/reg-charge-runtime-verify.py). Every
`record(...)` reflects a browser-observed condition — no DB queries are used
to fabricate UI results.

Written to validate migration 00060 (notification_preferences) against the
long-running local dev Supabase instance after `supabase migration up`.

Verifies, end to end:

  * /settings/notifications loads WITHOUT the
    "Could not find the table 'public.notification_preferences' in the
    schema cache" error (the regression this run was written for)
  * all 8 existing notification categories are rendered
  * missing preference rows default to ENABLED (every toggle starts On)
  * toggling a category off persists across a full page reload, while the
    untouched categories stay enabled (default-on merge)
  * the toggle is restored back to enabled afterwards (state left clean)
  * the notification bell still works: the panel opens, shows the inbox
    chrome ("Mark all read") and either items or the empty state
  * no browser console errors / uncaught exceptions during the whole run
"""

import io
import json
import os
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
CDP_PORT = 9242
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-notifications-verify")
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"

NOTIF_PAGE = f"{APP_URL}/settings/notifications"

# The 8 categories of the existing taxonomy (NOTIFICATION_TYPES), exactly as
# labelled by components/notification/notification-preferences-form.tsx.
CATEGORIES = [
    "Installment due soon",
    "Installment due tomorrow",
    "Overdue installments",
    "Registration deadline approaching",
    "BMR status changes",
    "Payments received",
    "Refund status changes",
    "Document deadlines",
]
TOGGLE_CATEGORY = "Refund status changes"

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
                    if method == "Runtime.consoleAPICalled":
                        if msg.get("params", {}).get("type") == "error":
                            console_errors.append(json.dumps(msg["params"])[:600])
                    elif method == "Log.entryAdded":
                        if msg.get("params", {}).get("entry", {}).get("level") == "error":
                            console_errors.append(json.dumps(msg["params"])[:600])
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


def wait_for(cdp, expression, timeout=45, interval=0.3):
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



SET_INPUT_VALUE = (
    "(function(el, value){"
    "  if (!el) return false;"
    "  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value);"
    "  el.dispatchEvent(new Event('input', { bubbles: true }));"
    "  return true;"
    "})"
)


def login(cdp):
    navigate(cdp, f"{APP_URL}/login")
    wait_for(cdp, "document.getElementById('email') !== null", timeout=30)
    wait_for(cdp, "document.getElementById('password') !== null", timeout=10)
    record("login: page loaded with email + password inputs", True, "path=/login")
    js(cdp, SET_INPUT_VALUE + "(document.getElementById('email'), '%s')" % EMAIL)
    js(cdp, SET_INPUT_VALUE + "(document.getElementById('password'), '%s')" % PASSWORD)
    js(cdp, "document.querySelector('form').requestSubmit()")
    wait_for(cdp, "location.pathname !== '/login'", timeout=30)
    record("login: authenticated session established", True, js(cdp, "location.pathname"))


# Row-state reader for one category: the checkbox state plus the row's own
# On/Off text, so assertions reflect what a user actually sees.
ROW_STATE = (
    "(function(){"
    "  var input = document.querySelector('input[type=checkbox][aria-label=\"%s\"]');"
    "  if (!input) return null;"
    "  var row = input.closest('label');"
    "  return { checked: input.checked, disabled: input.disabled,"
    "           text: row ? row.innerText.replace(/\\s+/g, ' ').trim() : '' };"
    "})()"
)


def row_state(cdp, label):
    return js(cdp, ROW_STATE % label)


def all_rows(cdp):
    return js(
        cdp,
        "(function(){"
        "  var inputs = Array.from(document.querySelectorAll('ul input[type=checkbox][aria-label]'));"
        "  return inputs.map(function(i){"
        "    var row = i.closest('label');"
        "    return { label: i.getAttribute('aria-label'), checked: i.checked, disabled: i.disabled,"
        "             text: row ? row.innerText.replace(/\\s+/g, ' ').trim() : '' };"
        "  });"
        "})()",
    )


def toggle_and_settle(cdp, label, expect_checked):
    """Click a category toggle and wait for the optimistic update + server
    action to settle (checkbox enabled again and in the expected state)."""
    js(cdp, "(function(){var i = document.querySelector('input[type=checkbox][aria-label=\"%s\"]'); i.click();})()" % label)
    time.sleep(0.2)
    wait_for(
        cdp,
        "(function(){var i = document.querySelector('input[type=checkbox][aria-label=\"%s\"]');"
        " return i && !i.disabled && i.checked === %s;})()" % (label, "true" if expect_checked else "false"),
        timeout=20,
    )
    time.sleep(0.4)
    return row_state(cdp, label)



def main():
    proc = launch_chrome()
    cdp = None
    try:
        cdp = CDP(get_page_ws())
        cdp.send("Page.enable")
        cdp.send("Runtime.enable")
        cdp.send("Log.enable")

        login(cdp)

        # 1. Page loads WITHOUT the schema-cache error (the reported bug).
        navigate(cdp, NOTIF_PAGE)
        wait_for(cdp, "document.querySelectorAll('ul input[type=checkbox][aria-label]').length === 8", timeout=90)
        body = js(cdp, "document.body.innerText") or ""
        no_cache_err = (
            "schema cache" not in body
            and "Could not find the table" not in body
            and "notification_preferences" not in body
        )
        record("page: /settings/notifications loads without schema-cache error", no_cache_err, f"len={len(body)}")

        # 2. All 8 existing categories are rendered.
        rows = all_rows(cdp) or []
        labels = [r["label"] for r in rows]
        record("page: all 8 notification categories rendered", len(rows) == 8, f"count={len(rows)}")
        missing = [c for c in CATEGORIES if c not in labels]
        record("page: expected category labels present", not missing, f"missing={missing or 'none'}")

        # 3. Missing preference rows default to enabled.
        all_on = all(r["checked"] and r["text"].endswith("On") for r in rows if not r["disabled"])
        record("default: every category is enabled (missing row == enabled)", all_on,
               ", ".join(f"{r['label']}={'On' if r['checked'] else 'Off'}" for r in rows))

        # 4. Toggle one category OFF and verify it persists after reload.
        state = toggle_and_settle(cdp, TOGGLE_CATEGORY, expect_checked=False)
        record("toggle: category switched to Off optimistically",
               bool(state) and not state["checked"] and state["text"].endswith("Off"),
               f"{TOGGLE_CATEGORY} -> {'Off' if state and not state['checked'] else state}")

        navigate(cdp, NOTIF_PAGE)
        wait_for(cdp, "document.querySelectorAll('ul input[type=checkbox][aria-label]').length === 8", timeout=45)
        rows = all_rows(cdp) or []
        toggled = next((r for r in rows if r["label"] == TOGGLE_CATEGORY), None)
        others = [r for r in rows if r["label"] != TOGGLE_CATEGORY]
        record("persist: toggle survives full page reload",
               bool(toggled) and not toggled["checked"] and toggled["text"].endswith("Off"),
               f"{TOGGLE_CATEGORY}={toggled['text'].split()[-1] if toggled else 'row-missing'}")
        record("persist: untouched categories still default-enabled", all(r["checked"] for r in others),
               f"{sum(1 for r in others if r['checked'])}/{len(others)} enabled")

        # 5. Restore the category to enabled (leave state clean) and re-verify.
        toggle_and_settle(cdp, TOGGLE_CATEGORY, expect_checked=True)
        navigate(cdp, NOTIF_PAGE)
        wait_for(cdp, "document.querySelectorAll('ul input[type=checkbox][aria-label]').length === 8", timeout=45)
        rows = all_rows(cdp) or []
        restored = all(r["checked"] for r in rows)
        record("restore: category re-enabled and persisted", restored,
               ", ".join(f"{r['label']}={'On' if r['checked'] else 'Off'}" for r in rows))

        # 6. The notification bell still works (panel opens with inbox chrome).
        navigate(cdp, f"{APP_URL}/bmrs")
        wait_for(cdp, "document.querySelector('button[aria-label^=Notifications]') !== null", timeout=45)
        js(cdp, "document.querySelector('button[aria-label^=Notifications]').click()")
        time.sleep(0.6)
        panel = js(
            cdp,
            "(function(){"
            "  var p = document.querySelector('[role=dialog][aria-label=Notifications]');"
            "  if (!p) return null;"
            "  return { text: p.innerText.replace(/\\s+/g, ' ').trim().slice(0, 300) };"
            "})()",
        )
        ok_panel = bool(panel) and "Mark all read" in panel["text"]
        record("bell: panel opens with inbox (Mark all read + items/empty state)", ok_panel,
               (panel or {}).get("text", "panel not found")[:200])

        # 7. No browser console errors / uncaught exceptions during the run.
        schema_related = [e for e in console_errors if "schema cache" in e or "PGRST" in e]
        record("console: no errors / uncaught exceptions during run", not console_errors,
               (f"{len(console_errors)} error(s); schema-cache related: {len(schema_related)}" if console_errors else "clean"))
        for e in console_errors[:5]:
            print(f"    console-error: {e}", flush=True)

    finally:
        if cdp:
            cdp.close()
        proc.terminate()

    failed = [r for r in results if not r[1]]
    print("\n== NOTIFICATIONS RUNTIME VERIFY: " + ("ALL PASSED" if not failed else f"{len(failed)} FAILED") + " ==", flush=True)
    for name, ok, detail in results:
        print(f"  {'PASS' if ok else 'FAIL'} {name}", flush=True)
    sys.exit(0 if not failed else 1)


if __name__ == "__main__":
    main()

