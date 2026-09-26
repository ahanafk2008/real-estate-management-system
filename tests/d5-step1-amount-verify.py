"""D-5 live verification — Step-1 Payment amount validation in the Record wizard.

Drives the shipped Record Payment wizard in a real (headless) Chrome via CDP
against the local dev server, checking that the Payment information step
refuses, at Step 1, every amount the server's `requireAmount` rule would refuse
(shared rule: lib/payments/amount — positive, at most 2 decimal places), with
the canonical message and a disabled Continue, and that valid amounts still
advance normally.

  A. INVALID AMOUNTS `1500.005`, `0.001`, `0`, `-1` (fresh wizard each):
       - the canonical error text renders inside the sheet
       - Continue is disabled; clicking it returns false and the wizard stays
         on Step 1 ("Payment information") — no step advance
       - aria-invalid="true", aria-describedby resolves to the error element
         holding the canonical text, and the Amount label's htmlFor resolves
         to the number input (labelledByFor)
       - focus stays on the amount input (no focus loss to <body>)
       - the typed value is preserved (no silent sanitisation / round-trip)
       - the error paragraph sits inside the viewport horizontally and is not
         clipped
  B. VALID AMOUNTS `1500`, `1500.5`, `1500.50` (fresh wizard each):
       - no error, no aria-invalid, no aria-describedby
       - Continue enabled; clicking advances to "Method details" (Step 2 of 4)
         with focus landing on the step heading (C2/D2 regression)
       - Previous returns to Step 1 with focus back on its heading
  C. EDIT invalid -> cleared -> valid inside ONE wizard:
       - `1500.005` shows the error and disables Continue; clearing keeps the
         error; retyping `1500.50` clears it and re-enables Continue, which
         then advances to Step 2
  D. RESPONSIVE widths 320 / 360 / 375 / 390 / 393 / 402 / 412 / 1280:
       - the canonical error renders, fits the viewport horizontally, is not
         clipped, and adds no horizontal document overflow over the clean
         Step-1 baseline measured on the same sheet
       - the amount input stays inside the viewport
       - invalid keeps Continue disabled; `1500.50` re-enables it; at 320 and
         1280 the full Step-1 -> Step-2 -> Previous round trip works

No DB writes: the wizard is never submitted (payment-row count is asserted
unchanged). Console errors are collected and must stay empty.

Modelled on tests/d1d3-payment-failure-verify.py and
tests/d4-allocation-edit-verify.py (shared harness: settlement-runtime-verify.py).
Usage: python tests/d5-step1-amount-verify.py
"""
import importlib.util
import json
import os
import time
import urllib.error
import urllib.request

spec = importlib.util.spec_from_file_location(
    "srv",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "settlement-runtime-verify.py"),
)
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

# Canonical copy of the D-5 client message (components/payment/record-wizard.tsx).
CANON = "Enter a positive amount with no more than 2 decimal places."

INVALID_CASES = ("1500.005", "0.001", "0", "-1")
VALID_CASES = ("1500", "1500.5", "1500.50")
WIDTHS = (320, 360, 375, 390, 393, 402, 412, 1280)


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
# The AppShell mounts an always-present mobile drawer with role="dialog" BEFORE
# the page content, so the wizard sheet is located by content — the financial
# summary label present on every step at every viewport.
RECORD_SHEET = (
    "(() => { const ds = Array.from(document.querySelectorAll('[role=\\\"dialog\\\"]')); "
    "return ds.find(d => (d.innerText || '').toLowerCase().includes('total outstanding balance')) || null; })()"
)


def sheet_finder(selector):
    return f"(() => {{ const sheet = {RECORD_SHEET}; return sheet ? sheet.querySelector({json.dumps(selector)}) : null; }})()"


# One read of every piece of Step-1 state the D-5 acceptance criteria care about.
STEP1_JS = """
(() => {
  const sheet = __SHEET__;
  if (!sheet) return null;
  const amount = sheet.querySelector('input[type=number]');
  const h2 = [...sheet.querySelectorAll('h2')].find(x => x.tabIndex === -1) || sheet.querySelector('h2');
  const btns = [...sheet.querySelectorAll('button')];
  const cont = btns.find(b => (b.innerText || '').trim() === 'Continue');
  const label = amount
    ? [...sheet.querySelectorAll('label')].find(l => (l.textContent || '').trim().startsWith('Amount'))
    : null;
  const db = amount ? amount.getAttribute('aria-describedby') : null;
  const err = db ? document.getElementById(db) : null;
  const rect = err ? err.getBoundingClientRect() : null;
  const irect = amount ? amount.getBoundingClientRect() : null;
  const active = document.activeElement;
  let labelResolves = false;
  if (label && label.htmlFor) {
    const t = document.getElementById(label.htmlFor);
    labelResolves = !!t && t.tagName === 'INPUT' && t.type === 'number';
  }
  return {
    heading: h2 ? (h2.innerText || '').replace(/\\s+/g, ' ').trim() : null,
    value: amount ? amount.value : null,
    inputId: amount ? amount.id : null,
    continuePresent: !!cont,
    continueDisabled: cont ? (cont.disabled === true) : null,
    errorText: err ? (err.innerText || '').trim() : null,
    errorVisible: !!rect && rect.width > 0 && rect.height > 0,
    errorClipped: err ? (err.scrollHeight - err.clientHeight) : null,
    ariaInvalid: amount ? amount.getAttribute('aria-invalid') : null,
    describedBy: db,
    describedByResolves: !!err,
    labelFor: label ? label.htmlFor : null,
    labelResolves: labelResolves,
    focusOnAmount: !!amount && active === amount,
    focusTag: active ? active.tagName : null,
    innerWidth: window.innerWidth,
    docWidth: document.documentElement.scrollWidth,
    errorRect: rect ? {
      left: Math.round(rect.left), right: Math.round(rect.right),
      top: Math.round(rect.top), bottom: Math.round(rect.bottom),
    } : null,
    inputRect: irect ? { left: Math.round(irect.left), right: Math.round(irect.right) } : null,
    sheetText: (sheet.innerText || '').trim().length,
  };
})()
""".replace("__SHEET__", RECORD_SHEET)


def step1(cdp):
    return h.js(cdp, STEP1_JS)


def focus_info(cdp):
    return h.js(
        cdp,
        "(() => { const el = document.activeElement;"
        " return { tag: el.tagName, text: (((el.innerText || '') + ' ' +"
        " (el.getAttribute('aria-label') || '')) || '').replace(/\\s+/g, ' ').trim().slice(0, 80) }; })()",
    )


def focus_amount(cdp):
    return h.js(
        cdp,
        f"(() => {{ const el = {sheet_finder('input[type=number]')};"
        " if (!el) return false; el.focus(); return document.activeElement === el; })()",
    )


def set_step1_amount(cdp, value):
    return set_value(cdp, sheet_finder("input[type=number]"), value)


def click_continue(cdp):
    return click_button(cdp, RECORD_SHEET, "Continue")


def reach_step1(cdp, bmr_id):
    """Open a fresh Record Payment wizard on the BMR's Payments tab (Step 1)."""
    h.navigate(cdp, f"{APP_URL}/bmrs/{bmr_id}?tab=payments")
    h.wait_for(cdp, "document.body.innerText.includes('Record Payment')", timeout=60)
    cdp.listen()
    assert click_button(cdp, MAIN, "Record Payment"), "Record Payment button unavailable"
    h.wait_for(cdp, f"({RECORD_SHEET}) !== null", timeout=30)
    h.wait_for(cdp, f"({RECORD_SHEET}).querySelector('input[type=number]') !== null", timeout=30)
    time.sleep(0.4)
    st = step1(cdp)
    assert st, "step-1 state unreadable after opening the wizard"
    return st


def payments_count(bmr_id):
    return len(rest(f"/rest/v1/payments?select=id&bmr_id=eq.{bmr_id}"))


def pick_bmr():
    """First ACTIVE BMR whose ledger still shows > 4000 outstanding and which
    has an ACTIVE installment with at least 2000 left, so every valid case
    (<= 1500.50) is below the wizard's own over-balance gate."""
    ledgers = rest(
        "/rest/v1/v_bmr_ledger?select=bmr_id,bmr_number,remaining"
        "&bmr_status=eq.ACTIVE&remaining=gt.4000&order=bmr_number.asc"
    )
    for L in ledgers:
        insts = rest(
            f"/rest/v1/installments?select=amount,paid_amount&bmr_id=eq.{L['bmr_id']}"
            "&status=eq.ACTIVE&order=installment_no.asc"
        )
        best = max((float(i["amount"] or 0) - float(i["paid_amount"] or 0)) for i in insts) if insts else 0
        if best >= 2000:
            return L
    return None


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

        ledger = pick_bmr()
        assert ledger, "no ACTIVE BMR with remaining > 4000 and an installment of >= 2000 left"
        bmr_id = ledger["bmr_id"]
        print(f"using BMR {ledger['bmr_number']} ({bmr_id})", flush=True)
        count0 = payments_count(bmr_id)

        # ================= A. INVALID AMOUNTS ===============================
        for value in INVALID_CASES:
            reach_step1(cdp, bmr_id)
            assert focus_amount(cdp), "amount input not focusable"
            assert set_step1_amount(cdp, value), f"amount input missing for {value}"
            time.sleep(0.4)
            st = step1(cdp)
            record(f"A:{value} canonical error shown", bool(st) and st["errorText"] == CANON, str(st and st["errorText"]))
            record(f"A:{value} error visible", bool(st) and st["errorVisible"])
            record(f"A:{value} typed value preserved (no sanitiser)", bool(st) and st["value"] == value, str(st and st["value"]))
            record(f"A:{value} focus stays on the amount input", bool(st) and st["focusOnAmount"], str(st and st["focusTag"]))
            record(f"A:{value} aria-invalid=true", bool(st) and st["ariaInvalid"] == "true", str(st and st["ariaInvalid"]))
            record(
                f"A:{value} aria-describedby resolves to the error",
                bool(st) and st["describedBy"] and st["describedByResolves"] and st["errorText"] == CANON,
                str(st and st["describedBy"]),
            )
            record(
                f"A:{value} Amount label htmlFor resolves to the input",
                bool(st) and st["labelFor"] and st["labelFor"] == st["inputId"] and st["labelResolves"],
                str(st and (st["labelFor"], st["inputId"])),
            )
            record(f"A:{value} Continue disabled", bool(st) and st["continueDisabled"] is True)
            clicked = click_continue(cdp)
            time.sleep(0.4)
            st2 = step1(cdp)
            record(
                f"A:{value} no step advance on Continue",
                clicked is False
                and bool(st2)
                and st2["heading"] is not None
                and "Payment information" in st2["heading"],
                f"clicked={clicked} heading={st2 and st2['heading']}",
            )
            g = st2 or st
            record(
                f"A:{value} error inside the viewport (horizontal)",
                bool(g) and g["errorRect"] and g["errorRect"]["left"] >= -1 and g["errorRect"]["right"] <= g["innerWidth"] + 1,
                str(g and g["errorRect"]),
            )
            record(
                f"A:{value} error text not clipped",
                bool(g) and g["errorClipped"] is not None and g["errorClipped"] <= 1,
                str(g and g["errorClipped"]),
            )
            cdp.listen()

        # ================= B. VALID AMOUNTS =================================
        for value in VALID_CASES:
            reach_step1(cdp, bmr_id)
            assert focus_amount(cdp), "amount input not focusable"
            assert set_step1_amount(cdp, value), f"amount input missing for {value}"
            time.sleep(0.4)
            st = step1(cdp)
            record(f"B:{value} no error for a valid amount", bool(st) and st["errorText"] is None, str(st and st["errorText"]))
            record(
                f"B:{value} aria-invalid / aria-describedby cleared",
                bool(st) and st["ariaInvalid"] is None and st["describedBy"] is None,
                str(st and (st["ariaInvalid"], st["describedBy"])),
            )
            record(f"B:{value} Continue enabled", bool(st) and st["continueDisabled"] is False)
            clicked = click_continue(cdp)
            time.sleep(0.5)
            st2 = step1(cdp)
            fi = focus_info(cdp)
            record(
                f"B:{value} advances to Method details",
                clicked is True and bool(st2) and st2["heading"] and "Method details" in st2["heading"],
                f"clicked={clicked} heading={st2 and st2['heading']}",
            )
            record(
                f"B:{value} step heading takes focus (C2/D2)",
                fi["tag"] == "H2" and "Step 2 of 4" in fi["text"],
                str(fi),
            )
            back = click_button(cdp, RECORD_SHEET, "Previous")
            time.sleep(0.5)
            st3 = step1(cdp)
            fi3 = focus_info(cdp)
            record(
                f"B:{value} Previous returns to Step 1 with heading focus",
                back is True
                and bool(st3)
                and st3["heading"]
                and "Payment information" in st3["heading"]
                and fi3["tag"] == "H2"
                and "Step 1 of 4" in fi3["text"],
                f"{st3 and st3['heading']} / {fi3}",
            )
            cdp.listen()

        # ================= C. EDIT invalid -> valid =========================
        reach_step1(cdp, bmr_id)
        assert focus_amount(cdp), "amount input not focusable"
        assert set_step1_amount(cdp, "1500.005")
        time.sleep(0.4)
        st = step1(cdp)
        record(
            "C: 1500.005 shows the error and disables Continue",
            bool(st) and st["errorText"] == CANON and st["continueDisabled"] is True,
            str(st and (st["errorText"], st["continueDisabled"])),
        )
        assert set_step1_amount(cdp, "")
        time.sleep(0.4)
        st = step1(cdp)
        record(
            "C: clearing the field keeps the error and Continue disabled",
            bool(st) and st["errorText"] == CANON and st["continueDisabled"] is True,
            str(st and (st["errorText"], st["continueDisabled"])),
        )
        assert set_step1_amount(cdp, "1500.50")
        time.sleep(0.4)
        st = step1(cdp)
        record(
            "C: retyping 1500.50 clears the error and re-enables Continue",
            bool(st) and st["errorText"] is None and st["continueDisabled"] is False and st["ariaInvalid"] is None,
            str(st and (st["errorText"], st["continueDisabled"], st["ariaInvalid"])),
        )
        clicked = click_continue(cdp)
        time.sleep(0.5)
        fi = focus_info(cdp)
        st2 = step1(cdp)
        record(
            "C: re-enabled Continue advances to Method details",
            clicked is True and bool(st2) and st2["heading"] and "Method details" in st2["heading"],
            f"clicked={clicked} heading={st2 and st2['heading']}",
        )
        record(
            "C: step heading takes focus after the edit recovery",
            fi["tag"] == "H2" and "Step 2 of 4" in fi["text"],
            str(fi),
        )
        cdp.listen()

        # ================= D. RESPONSIVE WIDTHS =============================
        for w in WIDTHS:
            cdp.send(
                "Emulation.setDeviceMetricsOverride",
                {"width": w, "height": 900, "deviceScaleFactor": 1, "mobile": False},
            )
            time.sleep(0.3)
            base = reach_step1(cdp, bmr_id)
            allowed = max(base["docWidth"], base["innerWidth"])
            assert focus_amount(cdp), f"amount input not focusable @{w}"
            assert set_step1_amount(cdp, "1500.005"), f"amount input missing @{w}"
            time.sleep(0.4)
            st = step1(cdp)
            record(f"D@{w}: canonical error shown", bool(st) and st["errorText"] == CANON, str(st and st["errorText"]))
            record(f"D@{w}: error visible", bool(st) and st["errorVisible"])
            record(
                f"D@{w}: error inside the viewport (horizontal)",
                bool(st) and st["errorRect"] and st["errorRect"]["left"] >= -1 and st["errorRect"]["right"] <= st["innerWidth"] + 1,
                str(st and st["errorRect"]),
            )
            record(
                f"D@{w}: error text not clipped",
                bool(st) and st["errorClipped"] is not None and st["errorClipped"] <= 1,
                str(st and st["errorClipped"]),
            )
            record(
                f"D@{w}: amount input inside the viewport",
                bool(st) and st["inputRect"] and st["inputRect"]["left"] >= -1 and st["inputRect"]["right"] <= st["innerWidth"] + 1,
                str(st and st["inputRect"]),
            )
            record(
                f"D@{w}: no NEW horizontal overflow from the error",
                bool(st) and st["docWidth"] <= allowed,
                f"baseline={allowed} after={st and st['docWidth']}",
            )
            record(f"D@{w}: Continue disabled for the invalid amount", bool(st) and st["continueDisabled"] is True)
            record(f"D@{w}: focus stays on the amount input", bool(st) and st["focusOnAmount"], str(st and st["focusTag"]))
            assert focus_amount(cdp), f"amount input not focusable for retype @{w}"
            assert set_step1_amount(cdp, "1500.50"), f"amount input missing for retype @{w}"
            time.sleep(0.4)
            st2 = step1(cdp)
            record(
                f"D@{w}: valid retype clears the error and enables Continue",
                bool(st2) and st2["errorText"] is None and st2["continueDisabled"] is False,
                str(st2 and (st2["errorText"], st2["continueDisabled"])),
            )
            if w in (320, 1280):
                clicked = click_continue(cdp)
                time.sleep(0.5)
                fi = focus_info(cdp)
                st3 = step1(cdp)
                record(
                    f"D@{w}: Step-1 -> Step-2 round trip works",
                    clicked is True
                    and bool(st3)
                    and st3["heading"]
                    and "Method details" in st3["heading"]
                    and fi["tag"] == "H2"
                    and "Step 2 of 4" in fi["text"],
                    f"clicked={clicked} heading={st3 and st3['heading']} focus={fi}",
                )
                back = click_button(cdp, RECORD_SHEET, "Previous")
                time.sleep(0.5)
                st4 = step1(cdp)
                record(
                    f"D@{w}: Previous returns to Step 1",
                    back is True and bool(st4) and st4["heading"] and "Payment information" in st4["heading"],
                    str(st4 and st4["heading"]),
                )
            cdp.listen()
        cdp.send("Emulation.clearDeviceMetricsOverride")

        # ================= GLOBAL GUARDS ====================================
        count1 = payments_count(bmr_id)
        record("no payment row was written (probe never submits)", count1 == count0, f"{count0} -> {count1}")
        record("console: no errors during the whole workflow", not cdp.console_errors, "; ".join(cdp.console_errors[:3]))

        failed = [r for r in results if not r[1]]
        print(f"\n{len(results) - len(failed)}/{len(results)} checks passed", flush=True)
        if failed:
            for name, _, detail in failed:
                print(f"FAILED: {name}: {detail}")
            raise SystemExit(1)
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


if __name__ == "__main__":
    main()






