"""D-4 live verification — allocation amount clear / retype editing behavior.

Drives the shipped Record Payment wizard in a real (headless) Chrome via CDP
against the local dev server, at the mandated viewport widths, with REAL
keyboard events only (`Input.dispatchKeyEvent`: Tab, Shift+Tab, Ctrl+A,
Backspace, typed characters) — no synthetic React `value` setters for the
amount fields under test.

Per full-matrix width (320 / 390 / 412 / 1280) the probe checks:

  A. Tab reaches a selected row's amount input; Ctrl+A + Backspace leaves the
     input mounted, the checkbox checked and focus in the input (the D-4
     defect), Continue disabled while the amount is incomplete; typing 1500
     retypes the allocation and updates Allocated / Unallocated.
  B. `0` then `.` then `5` keeps the input mounted/focused/selected and ends at
     0.5 (React's value tracker must not disturb the browser's in-progress
     "0." editing state).
  C. An empty selected amount keeps the row selected, the input mounted and
     Continue disabled — no silent deselection, no focus loss.
  D. An amount above Available still renders "Exceeds available" and keeps the
     input mounted/focused with the row selected.
  E. A valid amount (ret yped with a real Tab blur) enables Continue, updates
     the totals, normalises on blur (2800.00 -> 2800), and Auto-distribute +
     Review still work.

Extra widths (360 / 375 / 393 / 402) run the responsive scan: no horizontal
overflow, the amount input fully inside the viewport, stable row height when
the amount is cleared and retyped, readable allocation rows.

No DB writes: the wizard is never submitted from this probe (partial/full
submission regression lives in tests/partial-installment-verify.py).

Modelled on tests/d3-allocation-kb-audit.py and
tests/partial-installment-verify.py.
Usage: python tests/d4-allocation-edit-verify.py
"""
import importlib.util
import json
import os
import sys
import time

spec = importlib.util.spec_from_file_location(
    "srv",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "settlement-runtime-verify.py"),
)
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

APP_URL = h.APP_URL
BMR_ID = "7a8ec0e3-730e-49c0-bc7a-8b5ed85a48ce"  # BMR 218: 44+ allocation targets
INST = 7                                          # first installment row
PAY_AMOUNT = "2800"
results = []


def record(name, ok, detail=""):
    print(f"  {'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ""), flush=True)
    results.append((name, ok, detail))


# ---------------------------------------------------------------- real keyboard

def key_event(cdp, type_, key, code, vk, text=None, modifiers=0):
    params = {
        "type": type_, "key": key, "code": code,
        "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk, "modifiers": modifiers,
    }
    if text is not None:
        params["text"] = text
        params["unmodifiedText"] = text
    cdp.send("Input.dispatchKeyEvent", params)


def press(cdp, key, code, vk, modifiers=0):
    """A real non-text key press (Tab, Backspace, Ctrl+A …)."""
    key_event(cdp, "rawKeyDown", key, code, vk, None, modifiers)
    key_event(cdp, "keyUp", key, code, vk, None, modifiers)
    time.sleep(0.08)


def press_tab(cdp, shift=False):
    press(cdp, "Tab", "Tab", 9, 8 if shift else 0)


def press_ctrl_a(cdp):
    press(cdp, "a", "KeyA", 65, modifiers=2)  # Ctrl = 2


def press_backspace(cdp):
    press(cdp, "Backspace", "Backspace", 8)


def type_chars(cdp, text):
    """Real character input: rawKeyDown + char (inserts) + keyUp per char."""
    for ch in text:
        if ch == ".":
            key, code, vk = ".", "Period", 190
        else:
            key, code, vk = ch, "Digit" + ch, ord(ch)
        key_event(cdp, "rawKeyDown", key, code, vk)
        key_event(cdp, "char", key, code, vk, text=ch)
        key_event(cdp, "keyUp", key, code, vk)
        time.sleep(0.09)


# ---------------------------------------------------------------- page helpers

INST_CHECKBOX = f'input[aria-label="Allocate to Installment {INST}"]'
INST_INPUT = f'input[aria-label="Amount for Installment {INST}"]'

STATE_JS = (
    "(() => {"
    "  const cb = document.querySelector(" + json.dumps(INST_CHECKBOX) + ");"
    "  const amt = document.querySelector(" + json.dumps(INST_INPUT) + ");"
    "  const li = cb ? cb.closest('li') : null;"
    "  const cont = [...document.querySelectorAll('main button')].find(b => (b.innerText||'').trim() === 'Continue');"
    "  const totals = {};"
    "  for (const p of document.querySelectorAll('main p')) {"
    "    const label = p.previousElementSibling ? (p.previousElementSibling.innerText || '').trim() : '';"
    "    if (label === 'Allocated' || label === 'Unallocated') totals[label] = (p.innerText || '').trim();"
    "  }"
    "  const el = document.activeElement;"
    "  const rect = amt ? amt.getBoundingClientRect() : null;"
    "  return {"
    "    checked: cb ? cb.checked : null,"
    "    amountMounted: !!amt,"
    "    amountValue: amt ? amt.value : null,"
    "    focus: el === document.body ? 'BODY'"
    "      : (el === amt ? 'amount' : (el.getAttribute('aria-label') || el.tagName)),"
    "    continueDisabled: cont ? cont.disabled : null,"
    "    exceeds: li ? (li.innerText || '').includes('Exceeds available') : null,"
    "    rowText: li ? (li.innerText || '').replace(/\\s+/g, ' ').trim() : null,"
    "    totals: totals,"
    "    overflow: document.documentElement.scrollWidth > window.innerWidth,"
    "    inputInViewport: rect ? (rect.left >= 0 && rect.right <= window.innerWidth && rect.width > 0) : null,"
    "    rowHeight: li ? Math.round(li.getBoundingClientRect().height) : null"
    "  };"
    "})()"
)


def state(cdp):
    return h.js(cdp, STATE_JS)


def focus_el(cdp, selector):
    return h.js(cdp, "(() => { const el = document.querySelector(" + json.dumps(selector) + ");"
                     " if (!el) return false; el.scrollIntoView({ block: 'center' }); el.focus();"
                     " return document.activeElement === el; })()")


def click_continue(cdp):
    return h.js(cdp, "(() => { const b = [...document.querySelectorAll('main button')].find(x => (x.innerText||'').trim() === 'Continue');"
                     " if (!b || b.disabled) return false; b.click(); return true; })()")


def click_auto_distribute(cdp):
    return h.js(cdp, "(() => { const b = [...document.querySelectorAll('main button')].find(x => (x.innerText||'').includes('Auto-distribute'));"
                     " if (!b || b.disabled) return false; b.click(); return true; })()")


def set_page_amount(cdp, value):
    return h.js(cdp, "(() => { const el = document.querySelector('main input[type=\"number\"]');"
                     " if (!el) return false; const proto = window.HTMLInputElement.prototype;"
                     " Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, " + json.dumps(value) + ");"
                     " el.dispatchEvent(new Event('input', { bubbles: true }));"
                     " el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()")


def reach_allocation(cdp):
    """Step 1 (amount) -> step 2 (Cash has no details) -> step 3 Allocation."""
    h.navigate(cdp, f"{APP_URL}/financial/payments/new?bmr={BMR_ID}")
    h.wait_for(cdp, "document.querySelector('main input[type=\\\"number\\\"]') !== null", timeout=40)
    assert set_page_amount(cdp, PAY_AMOUNT), "step 1 amount input not settable"
    time.sleep(0.4)
    assert click_continue(cdp), "step 1 Continue unavailable"
    h.wait_for(cdp, "document.body.innerText.includes('No additional details required for Cash')", timeout=25)
    time.sleep(0.3)
    assert click_continue(cdp), "step 2 Continue unavailable"
    h.wait_for(cdp, "document.querySelector(" + json.dumps(INST_CHECKBOX) + ") !== null", timeout=25)
    time.sleep(0.4)


def select_row(cdp):
    return h.js(cdp, "(() => { const cb = document.querySelector(" + json.dumps(INST_CHECKBOX) + ");"
                     " if (!cb) return false; cb.scrollIntoView({ block: 'center' });"
                     " if (!cb.checked) cb.click(); return cb.checked; })()")



# ---------------------------------------------------------------- test runners

def run_full(cdp, width, height, label):
    """The complete A-E matrix at one width."""
    cdp.send("Emulation.setDeviceMetricsOverride",
             {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": width < 768})
    reach_allocation(cdp)
    record(f"{label}: allocation step reached", select_row(cdp) is True)
    time.sleep(0.3)
    s = state(cdp)
    record(f"{label} R: no horizontal overflow", s["overflow"] is False,
           f"scrollWidth={h.js(cdp, 'document.documentElement.scrollWidth')} innerWidth={width}")
    record(f"{label} R: amount input fully inside the viewport", s["inputInViewport"] is True)

    # --- A. clear and retype -------------------------------------------------
    focus_el(cdp, INST_CHECKBOX)
    time.sleep(0.2)
    press_tab(cdp)
    s = state(cdp)
    record(f"{label} A: Tab enters the allocation amount", s["focus"] == "amount", s["focus"])
    height_before = s["rowHeight"]
    press_ctrl_a(cdp)
    press_backspace(cdp)
    s = state(cdp)
    record(f"{label} A: Ctrl+A/Backspace keeps the input mounted and the row checked",
           s["amountMounted"] is True and s["checked"] is True and s["amountValue"] == "",
           json.dumps(s["amountValue"]))
    record(f"{label} A: focus stays in the amount input after clearing", s["focus"] == "amount", s["focus"])
    record(f"{label} A: Continue disabled while the amount is empty", s["continueDisabled"] is True)
    record(f"{label} A: no layout jump when the amount clears", s["rowHeight"] == height_before,
           f"{height_before} -> {s['rowHeight']}")
    type_chars(cdp, "1500")
    s = state(cdp)
    record(f"{label} A: retyped 1500 stays in the field, still focused",
           s["amountValue"] == "1500" and s["focus"] == "amount", json.dumps(s["amountValue"]))
    record(f"{label} A: allocated / unallocated track the retyped amount",
           s["totals"].get("Allocated") == "৳1,500" and s["totals"].get("Unallocated") == "৳1,300",
           json.dumps(s["totals"]))
    record(f"{label} A: Continue still disabled while 1500 of {PAY_AMOUNT} is allocated",
           s["continueDisabled"] is True)

    # --- B. `0` on the way to `0.5` -----------------------------------------
    press_ctrl_a(cdp)
    press_backspace(cdp)
    type_chars(cdp, "0")
    s = state(cdp)
    record(f"{label} B: typing 0 keeps the input mounted / focused / selected",
           s["amountMounted"] is True and s["checked"] is True and s["focus"] == "amount"
           and s["amountValue"] == "0",
           json.dumps({"value": s["amountValue"], "focus": s["focus"], "checked": s["checked"]}))
    type_chars(cdp, ".5")
    s = state(cdp)
    record(f"{label} B: 0 -> .5 completes to 0.5 without losing the row",
           s["amountValue"] == "0.5" and s["checked"] is True and s["focus"] == "amount",
           json.dumps({"value": s["amountValue"], "focus": s["focus"], "checked": s["checked"]}))
    record(f"{label} B: allocated picks up ৳0.5", s["totals"].get("Allocated") == "৳0.5",
           json.dumps(s["totals"]))

    # --- C. empty allocation -------------------------------------------------
    press_ctrl_a(cdp)
    press_backspace(cdp)
    s = state(cdp)
    record(f"{label} C: empty amount keeps the row selected and the input mounted",
           s["checked"] is True and s["amountMounted"] is True and s["amountValue"] == ""
           and s["focus"] == "amount",
           json.dumps({"focus": s["focus"], "checked": s["checked"]}))
    record(f"{label} C: empty amount keeps Continue disabled (incomplete allocation)",
           s["continueDisabled"] is True)
    record(f"{label} C: row is not replaced by 'Not selected'",
           "Not selected" not in (s["rowText"] or ""), s["rowText"])

    # --- D. excess amount ----------------------------------------------------
    type_chars(cdp, "9999")
    s = state(cdp)
    record(f"{label} D: 'Exceeds available' still shown", s["exceeds"] is True, s["rowText"])
    record(f"{label} D: excess keeps the input mounted / focused / selected",
           s["amountMounted"] is True and s["focus"] == "amount" and s["checked"] is True,
           json.dumps({"focus": s["focus"], "value": s["amountValue"]}))
    record(f"{label} D: Continue disabled on over-allocation", s["continueDisabled"] is True)


    # --- E. valid allocation, blur commit, auto-distribute, review ----------
    press_ctrl_a(cdp)
    type_chars(cdp, "2800.00")
    press_tab(cdp)
    s = state(cdp)
    record(f"{label} E: blur normalises the committed amount (2800.00 -> 2800)",
           s["amountValue"] == "2800", json.dumps(s["amountValue"]))
    record(f"{label} E: Tab moves focus onward (never BODY)", s["focus"] not in ("BODY", "amount"), s["focus"])
    record(f"{label} E: valid allocation updates the totals and enables Continue",
           s["totals"].get("Allocated") == "৳2,800" and s["totals"].get("Unallocated") == "৳0"
           and s["continueDisabled"] is False,
           json.dumps({"totals": s["totals"], "continueDisabled": s["continueDisabled"]}))
    press_tab(cdp, shift=True)
    s = state(cdp)
    record(f"{label} E: Shift+Tab returns to the amount input", s["focus"] == "amount", s["focus"])
    record(f"{label} E: Auto-distribute still re-fills the row", click_auto_distribute(cdp) is True)
    time.sleep(0.6)
    s = state(cdp)
    record(f"{label} E: Auto-distributed row holds the payment amount and Continue stays enabled",
           s["amountValue"] == "2800" and s["checked"] is True and s["continueDisabled"] is False,
           json.dumps({"value": s["amountValue"], "continueDisabled": s["continueDisabled"]}))
    assert click_continue(cdp), f"{label}: Continue unavailable before Review"
    h.wait_for(cdp, "document.body.innerText.includes('Total allocated')", timeout=25)
    review = " ".join((h.js(cdp, "document.querySelector('main').innerText") or "").split())
    record(f"{label} E: Review renders the allocation",
           f"Installment {INST}" in review and "৳2,800" in review and "Total allocated" in review,
           review[:150])
    cdp.listen()


def run_scan(cdp, width, height, label):
    """Responsive-only pass (the mandated extra widths)."""
    cdp.send("Emulation.setDeviceMetricsOverride",
             {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": width < 768})
    reach_allocation(cdp)
    record(f"{label}: allocation step reached", select_row(cdp) is True)
    time.sleep(0.3)
    s = state(cdp)
    record(f"{label} R: allocation row is readable", s["amountMounted"] is True
           and "Available" in (s["rowText"] or ""), s["rowText"])
    record(f"{label} R: no horizontal overflow", s["overflow"] is False,
           f"scrollWidth={h.js(cdp, 'document.documentElement.scrollWidth')} innerWidth={width}")
    record(f"{label} R: amount input fully inside the viewport", s["inputInViewport"] is True)
    height_before = s["rowHeight"]
    prior_value = s["amountValue"]
    assert focus_el(cdp, INST_INPUT), f"{label}: amount input not focusable"
    press_ctrl_a(cdp)
    press_backspace(cdp)
    s = state(cdp)
    record(f"{label} R: clearing keeps the row selected and the field mounted",
           s["checked"] is True and s["amountMounted"] is True and s["focus"] == "amount"
           and s["amountValue"] == "",
           json.dumps({"was": prior_value, "focus": s["focus"], "checked": s["checked"]}))
    record(f"{label} R: no layout jump when clearing", s["rowHeight"] == height_before,
           f"{height_before} -> {s['rowHeight']}")
    type_chars(cdp, "1500")
    s = state(cdp)
    record(f"{label} R: retyping stays inside the viewport without overflow",
           s["overflow"] is False and s["inputInViewport"] is True
           and s["totals"].get("Allocated") == "৳1,500",
           json.dumps({"totals": s["totals"], "overflow": s["overflow"]}))
    cdp.listen()



FULL_WIDTHS = [(320, 780), (390, 780), (412, 820), (1280, 900)]
SCAN_WIDTHS = [(360, 780), (375, 780), (393, 780), (402, 780)]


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
        record("login: console clean at login", not cdp.console_errors, "; ".join(cdp.console_errors[:2]))

        for width, height in FULL_WIDTHS:
            print(f"\n===== {width}px (full matrix) =====", flush=True)
            run_full(cdp, width, height, f"{width}px")
        for width, height in SCAN_WIDTHS:
            print(f"\n===== {width}px (responsive scan) =====", flush=True)
            run_scan(cdp, width, height, f"{width}px")

        cdp.listen()
        record("console: no errors during the workflow", not cdp.console_errors,
               "; ".join(cdp.console_errors[:3]))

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
