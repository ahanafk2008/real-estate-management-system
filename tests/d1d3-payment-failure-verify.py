"""
Live browser verification for the Record Payment failure experience
(defects D-1 + D-3) against the local dev server in a real (headless) Chrome.

  A. FAILED SUBMISSION — user-facing validation failure (whitespace-only
     Receipt number — the server rejects it with a validation error. Since
     D-5 the old trigger, a 3-decimal amount, is refused client-side at
     Step 1 and is covered by tests/d5-step1-amount-verify.py instead),
     driven entirely from the KEYBOARD (Tab to Record Payment, Enter):
       1. the wizard stays on Review (no jump to Allocation) and the review
          summary is still on screen
       2. a role="alert" banner appears at the TOP of Review with the
          canonical friendly message ("This payment could not be recorded.
          Check the payment amount and allocation, then try again.")
       3. focus lands on the alert; Tab from it reaches Previous / Record
          Payment (no focus loss to <body>, no keyboard trap)
       4. no raw internals anywhere in the sheet (Postgres, SQL, constraint,
          record_payment, apply_allocation_plan, stack-trace tokens)
       5. no payment row was written to the database
       6. a second keyboard submission with the identical input reproduces
          the identical message AND moves focus back to the alert
       7. spot regressions inline: D1 label association, C2 step-heading
          focus, D3 skip link
  B. RETRY TO SUCCESS — correct the amount, reallocate, resubmit:
       8. the stale error stays truthful until the retry, then clears
       9. double-click guard: the second rapid activation is rejected
      10. exactly ONE payment row is created (partial installment — the
          D-2 lifecycle), payment detail page renders
  C. D-3 SANITIZATION PROBE — two wizard tabs review the SAME full
     allocation; tab 1 submits first and fully funds the installment, so
     tab 2's now-stale plan makes record_payment reject with plpgsql text
     ("apply_allocation_plan: installment ... already fully paid ..."):
      11. the banner shows the canonical allocation message instead of the
          RPC wording, still focused, still on Review, zero raw tokens
      12. the rolled-back wizard submission writes no payment row
  D. VIEWPORTS 320 / 390 / 412 / 1280 — on each failure:
      13. alert fully inside the viewport, no overflow ADDED by the banner
          (the BMR page header row pre-overflows at ≤412px and serves as the
          measured baseline), no overlap with the summary box, no clipping,
          focus held
Console errors are collected throughout (must stay empty).

Modelled on tests/receipt-record-verify.py and tests/partial-installment-verify.py.
"""
import importlib.util
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

spec = importlib.util.spec_from_file_location("srv", os.path.join(os.path.dirname(__file__), "settlement-runtime-verify.py"))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)
# NOTE: settlement-runtime-verify.py already replaced sys.stdout with a UTF-8
# wrapper at import time; do NOT wrap it again.

ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]

APP_URL = h.APP_URL
results = []

# Canonical copies of lib/services/payment-failure.ts — if the UI shows
# anything other than these for a classified failure, D-3 is not fixed.
INPUT_CHECK = "This payment could not be recorded. Check the payment amount and allocation, then try again."
ALLOCATION_INVALID = (
    "This payment could not be recorded because the allocation is no longer valid. "
    "Please review the allocation and try again."
)
# Tokens that must NEVER appear in the failure surface.
BAD_TOKENS = [
    "Postgres", "SQL", "violates", "constraint", "relation", "column",
    "syntax error", "installments_check", "record_payment", "apply_allocation_plan",
    "over-allocated", "fully paid", "P0001", "23514", "uuid", "Error:", " at line ",
]


def record(name, ok, detail=""):
    print(f"  {'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ""), flush=True)
    results.append((name, ok, detail))


def rest(path):
    url = SUPA + path
    req = urllib.request.Request(url, headers={"apikey": SVC_KEY, "Authorization": f"Bearer {SVC_KEY}"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"REST {e.code} for {path}: {e.read().decode('utf-8', 'replace')[:400]}")
        raise


def num(value):
    try:
        return round(float(value), 2)
    except (TypeError, ValueError):
        return None

def click_button(cdp, scope_js, text, partial=False):
    pred = "t.startsWith(" + json.dumps(text) + ")" if partial else "t === " + json.dumps(text)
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


MAIN = "document.querySelector('main')"
# The AppShell mounts an always-present mobile drawer with role="dialog"
# BEFORE the page content, so the wizard sheet is located by content. The
# locator keys on the wizard's financial summary — present on every step at
# every viewport — because the C2 mobile stepper collapses to the CURRENT
# step only, so 'Payment information' disappears after step 1 at narrow widths.
RECORD_SHEET = (
    "(() => { const ds = Array.from(document.querySelectorAll('[role=\\\"dialog\\\"]')); "
    "return ds.find(d => (d.innerText || '').toLowerCase().includes('total outstanding balance')) || null; })()"
)
ALLOC_CHECKBOX = f"({RECORD_SHEET}).querySelector('input[aria-label^=\\\"Allocate to \\\"]')"


def sheet_finder(selector):
    return f"(() => {{ const sheet = {RECORD_SHEET}; return sheet ? sheet.querySelector({json.dumps(selector)}) : null; }})()"


def sheet_set(cdp, selector, value):
    return set_value(cdp, sheet_finder(selector), value)


# The Receipt number Field wires its label to the input (htmlFor), so the
# control is addressable without a dedicated aria-label.
RECEIPT_FINDER = (
    f"(() => {{ const sheet = {RECORD_SHEET};"
    " const l = sheet"
    " ? [...sheet.querySelectorAll('label')].find(x => (x.textContent || '').trim().startsWith('Receipt number'))"
    " : null;"
    " return l && l.htmlFor ? document.getElementById(l.htmlFor) : null; })()"
)


def set_receipt(cdp, value):
    return set_value(cdp, RECEIPT_FINDER, value)


def press_key(cdp, key, code, vk):
    """A real CDP key event so the browser performs its default action
    (Tab moves focus, Enter activates the focused button)."""
    params = {"type": "keyDown", "key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk}
    if key == "Enter":
        params["text"] = "\r"
    cdp.send("Input.dispatchKeyEvent", params)
    cdp.send(
        "Input.dispatchKeyEvent",
        {"type": "keyUp", "key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk},
    )
    time.sleep(0.2)

def open_record_wizard(cdp, bmr_id):
    """Open the Record Payment sheet from the BMR's Payments tab (step 1)."""
    h.navigate(cdp, f"{APP_URL}/bmrs/{bmr_id}?tab=payments")
    h.wait_for(cdp, "document.body.innerText.includes('Record Payment')", timeout=60)
    cdp.listen()
    assert click_button(cdp, MAIN, "Record Payment"), "Record Payment button unavailable"
    h.wait_for(cdp, f"({RECORD_SHEET}) !== null", timeout=30)
    h.wait_for(cdp, f"({RECORD_SHEET}).querySelector('input[type=number]') !== null", timeout=30)
    time.sleep(0.4)


def advance_to_allocation(cdp, amount, receipt=None):
    """Step 1 (amount + Cash) -> step 2 (method details) -> step 3 (allocation).

    `receipt` optionally fills the Receipt number field on Step 1 — used to
    provoke a server-side validation failure now that D-5 refuses a
    3-decimal amount before it can leave the browser."""
    assert sheet_set(cdp, "input[type=number]", amount), "amount input missing"
    if receipt is not None:
        assert set_receipt(cdp, receipt), "receipt input missing"
    time.sleep(0.4)
    assert click_button(cdp, RECORD_SHEET, "Continue"), "step 1 Continue unavailable"
    h.wait_for(cdp, f"({RECORD_SHEET}).innerText.includes('No additional details required for Cash')", timeout=25)
    time.sleep(0.4)
    assert click_button(cdp, RECORD_SHEET, "Continue"), "step 2 Continue unavailable"
    h.wait_for(cdp, ALLOC_CHECKBOX + " !== null", timeout=25)
    time.sleep(0.4)


def allocate_manual(cdp, installment_no, amount):
    selector = f'input[aria-label="Allocate to Installment {installment_no}"]'
    state = h.js(
        cdp,
        f"""
        (() => {{
          const sheet = {RECORD_SHEET};
          if (!sheet) return 'no-sheet';
          const cb = sheet.querySelector({json.dumps(selector)});
          if (!cb) return 'no-row';
          if (!cb.checked) cb.click();
          return 'ok';
        }})()
        """,
    )
    assert state == "ok", f"allocation row for installment {installment_no}: {state}"
    amount_selector = f'input[aria-label="Amount for Installment {installment_no}"]'
    h.wait_for(cdp, f"({RECORD_SHEET}).querySelector({json.dumps(amount_selector)}) !== null", timeout=20)
    assert sheet_set(cdp, amount_selector, amount), "per-installment amount input missing"
    time.sleep(0.5)


def continue_to_review(cdp):
    assert click_button(cdp, RECORD_SHEET, "Continue"), "step 3 Continue unavailable"
    h.wait_for(cdp, f"({RECORD_SHEET}).innerText.includes('Total allocated')", timeout=25)
    time.sleep(0.3)


def alert_state(cdp):
    return h.js(
        cdp,
        f"""
        (() => {{
          const sheet = {RECORD_SHEET};
          if (!sheet) return null;
          const a = sheet.querySelector('[role="alert"]');
          return a ? {{ text: (a.innerText || '').trim(), focused: document.activeElement === a }} : null;
        }})()
        """,
    )


def wait_alert(cdp, timeout=35):
    h.wait_for(
        cdp,
        f"(() => {{ const s = {RECORD_SHEET}; if (!s) return false; "
        "const a = s.querySelector('[role=\"alert\"]'); "
        "return a && (a.innerText || '').trim().length > 0; })()",
        timeout=timeout,
    )
    time.sleep(0.4)
    return alert_state(cdp)


def tokens_found(text):
    low = (text or "").lower()
    return [t for t in BAD_TOKENS if t.lower() in low]


def on_review(cdp):
    return bool(
        h.js(
            cdp,
            f"(() => {{ const s = {RECORD_SHEET}; if (!s) return false; "
            "const t = s.innerText || ''; return t.includes('Total allocated') && t.includes('Current Payment'); })()",
        )
    )


def payments_count(bmr_id):
    return len(rest(f"/rest/v1/payments?select=id&bmr_id=eq.{bmr_id}"))


def active_info(cdp):
    return h.js(
        cdp,
        "(() => { const el = document.activeElement; return { tag: el.tagName, text: ((el.innerText || '') + ' ' + (el.getAttribute('aria-label') || '')).trim().slice(0, 60) }; })()",
    )

def run_failure_flow(cdp, bmr_id, inst_no, amount_str, receipt=None):
    """Wizard → Review with input the server rejects (`receipt` optional)."""
    open_record_wizard(cdp, bmr_id)
    advance_to_allocation(cdp, amount_str, receipt=receipt)
    allocate_manual(cdp, inst_no, amount_str)
    continue_to_review(cdp)


def alert_geometry(cdp):
    return h.js(
        cdp,
        f"""
        (() => {{
          const sheet = {RECORD_SHEET};
          if (!sheet) return null;
          const a = sheet.querySelector('[role="alert"]');
          if (!a) return null;
          const r = a.getBoundingClientRect();
          const summary = Array.from(sheet.querySelectorAll('div')).find(
            d => (d.textContent || '').includes('Current Payment') && !d.querySelector('[role="alert"]')
          );
          const s = summary ? summary.getBoundingClientRect() : null;
          return {{
            innerWidth: window.innerWidth,
            docWidth: document.documentElement.scrollWidth,
            left: Math.round(r.left), right: Math.round(r.right),
            bottom: Math.round(r.bottom),
            summaryTop: s ? Math.round(s.top) : null,
            clipped: a.scrollHeight - a.clientHeight,
            focused: document.activeElement === a,
          }};
        }})()
        """,
    )


def pick_fixture():
    """First ACTIVE BMR with an untouched ACTIVE installment large enough to
    fund a partial payment and a later concurrent probe."""
    ledgers = rest(
        "/rest/v1/v_bmr_ledger?select=bmr_id,bmr_number,remaining"
        "&bmr_status=eq.ACTIVE&remaining=gt.4000&order=bmr_number.asc"
    )
    for L in ledgers:
        insts = rest(
            f"/rest/v1/installments?select=id,installment_no,amount,paid_amount,status"
            f"&bmr_id=eq.{L['bmr_id']}&status=eq.ACTIVE&order=installment_no.asc"
        )
        for i in insts:
            if num(i["paid_amount"]) == 0 and (num(i["amount"]) or 0) >= 2000:
                return L, i
    return None, None


def connect_new_tab():
    """A second page target in the same Chrome profile — it shares the login
    session cookies, so it drives the app exactly like a second browser tab."""
    req = urllib.request.Request(f"http://localhost:{h.CDP_PORT}/json/new?url=about:blank", method="PUT")
    with urllib.request.urlopen(req, timeout=10) as resp:
        info = json.loads(resp.read().decode())
    cdp2 = h.CDP(info["webSocketDebuggerUrl"])
    cdp2.send("Runtime.enable")
    cdp2.send("Page.enable")
    cdp2.send("Log.enable")
    return cdp2

def main():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")
        h.login(cdp)
        cdp.listen()
        record("console: clean at login", not cdp.console_errors, "; ".join(cdp.console_errors[:2]))

        ledger, inst = pick_fixture()
        assert inst, "no ACTIVE BMR with an untouched ACTIVE installment of at least 2000"
        bmr_id = ledger["bmr_id"]
        inst_id = inst["id"]
        inst_no = inst["installment_no"]
        inst_amount = num(inst["amount"])
        print(f"using BMR {ledger['bmr_number']} ({bmr_id}) installment #{inst_no} amount={inst_amount}", flush=True)

        # ============ A. KEYBOARD FAILED SUBMISSION (validation) ============
        count_before = payments_count(bmr_id)
        open_record_wizard(cdp, bmr_id)

        label_target = h.js(
            cdp,
            f"""
            (() => {{
              const s = {RECORD_SHEET};
              const l = [...s.querySelectorAll('label')].find(x => (x.textContent || '').trim().startsWith('Amount'));
              if (!l) return null;
              const el = l.htmlFor ? document.getElementById(l.htmlFor) : null;
              return el ? el.tagName + '|' + (el.type || '') : null;
            }})()
            """,
        )
        record("A (regression D1/C1): Amount label points at the amount input", label_target == "INPUT|number", str(label_target))

        # D-5: a 3-decimal amount can no longer leave Step 1, so the server-side
        # validation failure is provoked by the whitespace-only Receipt number
        # (requireOptionalString -> ValidationError -> canonical INPUT_CHECK).
        advance_to_allocation(cdp, "100.12", receipt="   ")
        focus_after_continue = active_info(cdp)
        record(
            "A (regression C2): step heading takes focus after Continue",
            focus_after_continue["tag"] == "H2" and "Step 3 of 4" in focus_after_continue["text"],
            str(focus_after_continue),
        )
        skip_link = h.js(cdp, f"({RECORD_SHEET}).querySelector('a[href=\\\"#wizard-actions\\\"]') !== null")
        record("A (regression D3): allocation skip link present", skip_link is True, str(skip_link))

        allocate_manual(cdp, inst_no, "100.12")
        continue_to_review(cdp)
        focus_on_review = active_info(cdp)
        record(
            "A: Review step heading takes focus",
            focus_on_review["tag"] == "H2" and "Review" in focus_on_review["text"],
            str(focus_on_review),
        )

        # Keyboard path: Tab -> Previous, Tab -> Record Payment, Enter.
        press_key(cdp, "Tab", "Tab", 9)
        first_tab = active_info(cdp)
        press_key(cdp, "Tab", "Tab", 9)
        second_tab = active_info(cdp)
        record(
            "A: Tab reaches Previous then Record Payment",
            first_tab["text"] == "Previous" and second_tab["text"] == "Record Payment",
            f"{first_tab['text']!r} -> {second_tab['text']!r}",
        )
        press_key(cdp, "Enter", "Enter", 13)

        alert = wait_alert(cdp)
        record("A: friendly alert appears on failure", bool(alert) and alert["text"] == INPUT_CHECK, str(alert))
        record("A: wizard stays on Review", on_review(cdp))
        record("A: page URL unchanged (no navigation)", h.js(cdp, "window.location.pathname").startswith(f"/bmrs/{bmr_id}"))
        record("A: focus moved to the alert", bool(alert) and alert["focused"])
        sheet_text = h.js(cdp, f"({RECORD_SHEET}).innerText") or ""
        leaked = tokens_found(sheet_text)
        record("A: no raw internals anywhere in the sheet", not leaked, str(leaked))
        record("A: no payment written by the failed submission", payments_count(bmr_id) == count_before)

        # Tab from the alert lands on Previous (useful controls, not <body>).
        press_key(cdp, "Tab", "Tab", 9)
        after_alert_tab = active_info(cdp)
        record(
            "A: Tab from the alert reaches Previous (no trap, no body focus)",
            after_alert_tab["text"] == "Previous" and after_alert_tab["tag"] == "BUTTON",
            str(after_alert_tab),
        )
        press_key(cdp, "Tab", "Tab", 9)
        back_on_button = active_info(cdp)
        record("A: Record Payment reachable again by keyboard", back_on_button["text"] == "Record Payment", str(back_on_button))
        press_key(cdp, "Enter", "Enter", 13)
        alert2 = wait_alert(cdp)
        record(
            "A: repeat failure reproduces the message and refocuses the alert",
            bool(alert2) and alert2["text"] == INPUT_CHECK and alert2["focused"],
            str(alert2),
        )
        record("A: still no payment after the second failure", payments_count(bmr_id) == count_before)
        cdp.listen()

        # ================= B. RETRY TO SUCCESS ===============================
        # Back to step 1, correct the amount, reallocate exactly, resubmit.
        for _ in range(3):
            assert click_button(cdp, RECORD_SHEET, "Previous"), "Previous unavailable while retreating"
            time.sleep(0.3)
        assert sheet_set(cdp, "input[type=number]", "100.12"), "amount input missing on step 1"
        # The retry must also clear the whitespace-only receipt that produced
        # the original failure, or the server would reject again.
        assert set_receipt(cdp, ""), "receipt input missing while retreating"
        time.sleep(0.4)
        assert click_button(cdp, RECORD_SHEET, "Continue"), "step 1 Continue unavailable (retry)"
        time.sleep(0.4)
        assert click_button(cdp, RECORD_SHEET, "Continue"), "step 2 Continue unavailable (retry)"
        h.wait_for(cdp, ALLOC_CHECKBOX + " !== null", timeout=25)
        time.sleep(0.3)
        allocate_manual(cdp, inst_no, "100.12")
        continue_to_review(cdp)
        stale = alert_state(cdp)
        record(
            "B: stale failure message stays truthful on Review until retry",
            bool(stale) and stale["text"] == INPUT_CHECK,
            str(stale),
        )

        click_expr = (
            f"(() => {{ const b = [...({RECORD_SHEET}).querySelectorAll('button')]"
            ".find(x => (x.innerText || '').trim() === 'Record Payment');"
            "if (!b || b.disabled) return false; b.click(); return true; })()"
        )
        first_click = h.js(cdp, click_expr)
        second_click = h.js(cdp, click_expr)
        record(
            "B: double-click guard rejects the second rapid activation",
            first_click is True and second_click is False,
            f"first={first_click} second={second_click}",
        )
        h.wait_for(cdp, "window.location.pathname.startsWith('/financial/payments/')", timeout=60)
        time.sleep(1.0)
        cdp.listen()

        payment_id = h.js(cdp, "window.location.pathname.split('/').filter(Boolean).pop()")
        record("B: redirect to payment detail", bool(re.fullmatch(r"[0-9a-f-]{36}", payment_id or "")), str(payment_id))
        count_after = payments_count(bmr_id)
        record("B: exactly ONE payment exists after retry", count_after == count_before + 1, f"{count_before} -> {count_after}")
        pay = rest(f"/rest/v1/payments?select=amount,status&id=eq.{payment_id}")[0]
        record(
            "B: DB stores the corrected partial payment ACTIVE",
            pay["status"] == "ACTIVE" and num(pay["amount"]) == 100.12,
            str(pay),
        )
        row = rest(f"/rest/v1/installments?select=amount,paid_amount,status&id=eq.{inst_id}")[0]
        record(
            "B (regression D2): installment holds exactly the partial payment",
            num(row["paid_amount"]) == 100.12 and row["status"] == "ACTIVE",
            str(row),
        )

        # ============ C. D-3 SANITIZATION PROBE (two concurrent wizards) ====
        # Both tabs review the SAME full-remaining allocation. Tab 1 submits
        # first and fully funds the installment; tab 2's now-stale plan is
        # rejected inside record_payment with plpgsql text
        # ("apply_allocation_plan: installment ... already fully paid ..."),
        # which must reach the user only as the canonical allocation message.
        count_c = payments_count(bmr_id)
        state = rest(f"/rest/v1/installments?select=amount,paid_amount&id=eq.{inst_id}")[0]
        remaining = round(num(state["amount"]) - num(state["paid_amount"]), 2)
        assert remaining >= 600, f"fixture remaining too small for the probe: {remaining}"
        run_failure_flow(cdp, bmr_id, inst_no, f"{remaining:.2f}")  # tab 1 at Review
        cdp2 = connect_new_tab()
        try:
            run_failure_flow(cdp2, bmr_id, inst_no, f"{remaining:.2f}")  # tab 2 at Review (stale plan)
            assert click_button(cdp, RECORD_SHEET, "Record Payment"), "tab 1 Record Payment unavailable"
            h.wait_for(cdp, "window.location.pathname.startsWith('/financial/payments/')", timeout=60)
            time.sleep(1.0)
            cdp.listen()
            count_c1 = payments_count(bmr_id)
            record("C: first submission recorded", count_c1 == count_c + 1, f"{count_c} -> {count_c1}")
            row_c = rest(f"/rest/v1/installments?select=amount,paid_amount&id=eq.{inst_id}")[0]
            record(
                "C: installment fully funded by the first payment",
                num(row_c["paid_amount"]) == num(row_c["amount"]),
                str(row_c),
            )
            # Tab 2 still holds the stale plan: its submission must fail safely.
            cdp2.send("Page.bringToFront")
            time.sleep(0.3)
            assert click_button(cdp2, RECORD_SHEET, "Record Payment"), "tab 2 Record Payment unavailable"
            alert_c = wait_alert(cdp2)
            record(
                "C: canonical allocation message instead of raw RPC text",
                bool(alert_c) and alert_c["text"] == ALLOCATION_INVALID,
                str(alert_c),
            )
            record("C: wizard stays on Review after the RPC rejection", on_review(cdp2))
            record("C: focus on the alert", bool(alert_c) and alert_c["focused"])
            sheet_c = h.js(cdp2, f"({RECORD_SHEET}).innerText") or ""
            leaked_c = tokens_found(sheet_c)
            record("C: no RPC/Postgres internals in the sheet", not leaked_c, str(leaked_c))
            record("C: rolled-back wizard submission wrote no payment", payments_count(bmr_id) == count_c1)
        finally:
            try:
                cdp2.close()
            except Exception:
                pass
        cdp.listen()

        # ================= D. VIEWPORTS ======================================
        # Sections A-C consumed the original fixture (it ends fully funded and
        # is no longer offered as an allocation target), so the viewport checks
        # use a fresh untouched installment.
        ledger_d, inst_d = pick_fixture()
        assert inst_d, "no untouched installment left for the viewport checks"
        bmr_d = ledger_d["bmr_id"]
        inst_no_d = inst_d["installment_no"]
        print(f"viewport fixture: BMR {ledger_d['bmr_number']} installment #{inst_no_d}", flush=True)
        for w in (320, 390, 412, 1280):
            cdp.send("Page.bringToFront")  # Section C left tab 2 in front
            cdp.send(
                "Emulation.setDeviceMetricsOverride",
                {"width": w, "height": 900, "deviceScaleFactor": 1, "mobile": False},
            )
            time.sleep(0.3)
            # Baseline for the overflow check: the BMR page header row itself
            # overflows horizontally at narrow widths BEFORE the wizard opens
            # (pre-existing, unrelated to the failure experience), so the
            # banner is judged on whether it ADDS any overflow.
            h.navigate(cdp, f"{APP_URL}/bmrs/{bmr_d}?tab=payments")
            h.wait_for(cdp, "document.body.innerText.includes('Record Payment')", timeout=60)
            baseline_w = h.js(cdp, "Math.max(document.documentElement.scrollWidth, window.innerWidth)")
            count_w = payments_count(bmr_d)
            run_failure_flow(cdp, bmr_d, inst_no_d, "100.12", receipt="   ")
            assert click_button(cdp, RECORD_SHEET, "Record Payment"), f"Record Payment unavailable @{w}"
            alert_w = wait_alert(cdp)
            record(f"D@{w}: canonical message", bool(alert_w) and alert_w["text"] == INPUT_CHECK, str(alert_w))
            record(f"D@{w}: focus on alert", bool(alert_w) and alert_w["focused"])
            leaked_w = tokens_found(h.js(cdp, f"({RECORD_SHEET}).innerText") or "")
            record(f"D@{w}: no raw internals", not leaked_w, str(leaked_w))
            g = alert_geometry(cdp)
            record(
                f"D@{w}: alert within the viewport",
                bool(g) and g["left"] >= -1 and g["right"] <= g["innerWidth"] + 1,
                str(g),
            )
            record(
                f"D@{w}: no NEW horizontal overflow from the failure banner",
                bool(g) and max(g["docWidth"], g["innerWidth"]) <= baseline_w,
                f"baseline={baseline_w} after={g and g['docWidth']}",
            )
            record(
                f"D@{w}: alert does not overlap the summary box",
                bool(g) and g["summaryTop"] is not None and g["bottom"] <= g["summaryTop"] + 1,
                str(g and (g["bottom"], g["summaryTop"])),
            )
            record(f"D@{w}: alert text not clipped", bool(g) and g["clipped"] <= 1, str(g and g["clipped"]))
            record(f"D@{w}: no payment written", payments_count(bmr_d) == count_w)
        cdp.send("Emulation.clearDeviceMetricsOverride")
        cdp.listen()

        record("console: no errors during the whole workflow", not cdp.console_errors, "; ".join(cdp.console_errors[:3]))

        failed = [r for r in results if not r[1]]
        print(f"\n{len(results) - len(failed)}/{len(results)} checks passed", flush=True)
        if failed:
            for name, _, detail in failed:
                print(f"FAILED: {name}: {detail}")
            sys.exit(1)
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


if __name__ == "__main__":
    main()
