"""
Live browser verification for the optional "Receipt number" field added to the
Record Payment wizard (components/payment/record-wizard.tsx).

Drives a real (headless) Chrome via CDP against the local dev server:

  A. Record a payment with receipt number "TEST-REC-001":
       1. wizard exposes an OPTIONAL Receipt number field (no required marker)
       2. Payment Detail page renders "TEST-REC-001"
       3. Payments list (search) renders "TEST-REC-001"
       4. Generate Receipt PDF is produced with "TEST-REC-001" (filename + bytes)
       5. DB row stores receipt_number = TEST-REC-001
  B. Record a second payment with the field left EMPTY:
       6. Payment Detail renders "-" for Receipt
       7. DB stores NULL receipt_number
  Console errors are collected throughout.

Modelled on tests/settlement-runtime-verify.py and tests/payment-refund-verify.py.
"""
import importlib.util
import io
import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.request
import zlib

spec = importlib.util.spec_from_file_location("srv", os.path.join(os.path.dirname(__file__), "settlement-runtime-verify.py"))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)
# NOTE: settlement-runtime-verify.py already replaced sys.stdout with a UTF-8
# wrapper at import time; do NOT wrap it again (double-wrapping the same buffer
# closes it when the first wrapper is garbage-collected).

ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
# API host port from supabase/config.toml [api] (the CLI default 54321 is
# WinNAT-reserved on this machine); derived from the same .env.local entry the
# Next.js app uses instead of hard-coding a port.
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]

APP_URL = h.APP_URL
results = []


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


DIALOG = "document.querySelector('[role=\\\"dialog\\\"]')"
MAIN = "document.querySelector('main')"
# The AppShell mounts an always-present mobile drawer with role="dialog"
# (aria-label="Navigation") BEFORE the page content, so querySelector singles out
# the wrong node. These instead locate the actual sheet dialogs by their content.
RECORD_SHEET = (
    "(() => { const ds = Array.from(document.querySelectorAll('[role=\"dialog\"]')); "
    "return ds.find(d => (d.innerText || '').includes('Payment information')) || null; })()"
)
PDF_SHEET = (
    "(() => { const ds = Array.from(document.querySelectorAll('[role=\"dialog\"]')); "
    "return ds.find(d => (d.innerText || '').includes('Generate Payment Receipt')) || null; })()"
)


def receipt_label_status(cdp):
    return h.js(
        cdp,
        f"""
        (() => {{
          const el = {RECORD_SHEET};
          if (!el) return null;
          const label = [...el.querySelectorAll('label')].find(x => (x.textContent || '').trim() === 'Receipt number');
          if (!label) return 'no-label';
          return {{ hasInput: !!label.parentElement.querySelector('input'), hasAsterisk: (label.textContent || '').includes('*') }};
        }})()
        """,
    )
def fill_amount(cdp, amount):
    return set_value(
        cdp,
        f"(() => {{ const el = {RECORD_SHEET}; return el ? el.querySelector('input[type=\\\"number\\\"]') : null; }})()",
        amount,
    )


def fill_receipt(cdp, value):
    return set_value(
        cdp,
        f"""
        (() => {{
          const el = {RECORD_SHEET};
          if (!el) return null;
          const label = [...el.querySelectorAll('label')].find(x => (x.textContent || '').trim() === 'Receipt number');
          return label ? label.parentElement.querySelector('input') : null;
        }})()
        """,
        value,
    )


def run_wizard(cdp, amount, receipt=None):
    """Walk the Record Payment wizard: step0 (amount/optional receipt) -> Cash -> auto allocate -> Record."""
    h.wait_for(cdp, f"({RECORD_SHEET}) !== null", timeout=30)
    h.wait_for(
        cdp,
        f"Array.from(({RECORD_SHEET}).querySelectorAll('label')).some(l => (l.textContent||'').trim() === 'Receipt number')",
        timeout=30,
    )
    ok = fill_amount(cdp, amount)
    assert ok, "could not set amount"
    if receipt is not None:
        ok = fill_receipt(cdp, receipt)
        assert ok, "could not set receipt number"
    time.sleep(0.4)
    ok = click_button(cdp, RECORD_SHEET, "Continue")
    assert ok, "step0 Continue unavailable"
    # Step 1: CASH needs no details -> Continue immediately.
    h.wait_for(cdp, f"({RECORD_SHEET}).innerText.includes('Method details')", timeout=20)
    time.sleep(0.4)
    ok = click_button(cdp, RECORD_SHEET, "Continue")
    assert ok, "step1 Continue unavailable"
    # Step 2: auto-distribute the full amount across installments.
    h.wait_for(cdp, f"({RECORD_SHEET}).innerText.includes('Allocation')", timeout=20)
    time.sleep(0.4)
    ok = click_button(cdp, RECORD_SHEET, "Auto-distribute payment", partial=True)
    assert ok, "Auto-distribute not clickable"
    time.sleep(0.9)
    ok = click_button(cdp, RECORD_SHEET, "Continue")
    assert ok, "step2 Continue unavailable"
    # Step 3: Review -> Record Payment.
    h.wait_for(cdp, f"({RECORD_SHEET}).innerText.includes('Review')", timeout=20)
    time.sleep(0.4)
    ok = click_button(cdp, RECORD_SHEET, "Record Payment")
    assert ok, "final Record Payment button unavailable"


def receipt_detail_value(cdp):
    return h.js(
        cdp,
        """
        (() => {
          const dt = [...document.querySelectorAll('dt')].find(x => (x.textContent || '').trim() === 'Receipt');
          return dt && dt.nextElementSibling ? dt.nextElementSibling.textContent.trim() : null;
        })()
        """,
    )


def find_download(dl_dir, timeout=25):
    deadline = time.time() + timeout
    while time.time() < deadline:
        files = [f for f in os.listdir(dl_dir) if not f.endswith(".crdownload")]
        if files:
            return os.path.join(dl_dir, files[0])
        time.sleep(0.5)
    return None


def pdf_contains(path, needle):
    data = open(path, "rb").read()
    n = needle.encode("latin-1")

    def hex_text_hit(buf):
        # pdf-lib writes content-stream text as PDF hex strings, e.g.
        # <544553542D5245432D303031> == "TEST-REC-001". Decode every hex
        # string found in buf and search the decoded latin-1 text.
        for hm in re.finditer(rb"<([0-9A-Fa-f\s]+)>", buf):
            hexstr = re.sub(rb"\s", b"", hm.group(1))
            if len(hexstr) % 2 != 0 or len(hexstr) < 4:
                continue
            try:
                text = bytes.fromhex(hexstr.decode("ascii")).decode("latin-1", errors="replace")
            except Exception:
                continue
            if needle in text:
                return True
        return False

    if n in data or hex_text_hit(data):
        return True
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", data, re.S):
        blob = m.group(1).rstrip(b"\r\n")
        for wbits in (15, -15):
            try:
                dec = zlib.decompress(blob, wbits)
            except Exception:
                continue
            if n in dec or hex_text_hit(dec):
                return True
    return False


def verify_receipt_pdf(cdp, payment_id):
    h.navigate(cdp, f"{APP_URL}/financial/payments/{payment_id}")
    h.wait_for(cdp, "document.body.innerText.includes('Generate Receipt')", timeout=30)
    dl_dir = os.path.join(os.environ.get("TEMP", os.path.abspath(".")), "rems-receipt-dl")
    shutil.rmtree(dl_dir, ignore_errors=True)
    os.makedirs(dl_dir, exist_ok=True)
    try:
        cdp.send("Page.setDownloadBehavior", {"behavior": "allow", "downloadPath": dl_dir})
    except Exception:
        cdp.send("Browser.setDownloadBehavior", {"behavior": "allow", "downloadPath": dl_dir})
    ok = click_button(cdp, MAIN, "Generate Receipt")
    assert ok, "Generate Receipt button not found"
    h.wait_for(cdp, f"({PDF_SHEET}) !== null", timeout=20)
    time.sleep(0.4)
    ok = click_button(cdp, PDF_SHEET, "Generate (", partial=True)
    assert ok, "Generate button not clickable"
    path = find_download(dl_dir)
    assert path, "no PDF downloaded"
    return path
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

        # ---- Pick an ACTIVE BMR with plenty remaining and an ACTIVE installment.
        # NOTE: full-installment payments are required here. The live database
        # still enforces installments_check (paid_amount = 0 or paid_amount =
        # amount) — migration 00034 relaxed apply_allocation_plan but the table
        # CHECK was never dropped, so partial installment allocations are
        # rejected by the DB. Paying full installment amounts avoids that
        # pre-existing rule while exercising the same receipt-number flow.
        PAY_AMOUNT = "2800"
        ledgers = rest(
            "/rest/v1/v_bmr_ledger?select=bmr_id,bmr_number,bmr_status,remaining"
            "&bmr_status=eq.ACTIVE&remaining=gt.8000&order=bmr_number.asc"
        )
        chosen = None
        for L in ledgers:
            insts = rest(
                f"/rest/v1/installments?select=id,status,amount,paid_amount&bmr_id=eq.{L['bmr_id']}&status=eq.ACTIVE"
            )
            if any((i["amount"] - (i["paid_amount"] or 0)) >= 2800 for i in insts):
                chosen = L
                break
        assert chosen, "no ACTIVE BMR with an unpaid installment available in seed data"
        bmr_id = chosen["bmr_id"]
        bmr_number = chosen["bmr_number"]
        print(f"using BMR {bmr_number} ({bmr_id}) remaining={chosen['remaining']}", flush=True)

        # ================= A. receipt number TEST-REC-001 =====================
        h.navigate(cdp, f"{APP_URL}/bmrs/{bmr_id}?tab=payments")
        h.wait_for(cdp, "document.body.innerText.includes('Record Payment')", timeout=30)
        cdp.listen()
        ok = click_button(cdp, MAIN, "Record Payment")
        record("A: Record Payment opens the wizard", ok)
        h.wait_for(cdp, f"({RECORD_SHEET}) !== null", timeout=30)
        h.wait_for(
            cdp,
            f"Array.from(({RECORD_SHEET}).querySelectorAll('label')).some(l => (l.textContent||'').trim() === 'Receipt number')",
            timeout=30,
        )
        st = receipt_label_status(cdp)
        record("A: Receipt number field present", isinstance(st, dict) and st.get("hasInput") is True, repr(st))
        record(
            "A: Receipt number field is OPTIONAL (no *)",
            isinstance(st, dict) and st.get("hasAsterisk") is False,
            repr(st),
        )

        run_wizard(cdp, PAY_AMOUNT, receipt="TEST-REC-001")
        h.wait_for(cdp, "window.location.pathname.startsWith('/financial/payments/')", timeout=40)
        time.sleep(1.0)
        cdp.listen()
        payment_id = h.js(cdp, "window.location.pathname.split('/').filter(Boolean).pop()")
        record("A: redirect to payment detail", bool(re.fullmatch(r"[0-9a-f-]{36}", payment_id or "")), payment_id)

        body = h.js(cdp, "document.body.innerText")
        record("A: Payment Detail displays TEST-REC-001", body and "TEST-REC-001" in body)
        rec_val = receipt_detail_value(cdp)
        record("A: Receipt detail row = TEST-REC-001", rec_val == "TEST-REC-001", repr(rec_val))

        rows = rest(f"/rest/v1/payments?select=id,receipt_number,amount&id=eq.{payment_id}")
        rec_db = rows[0]["receipt_number"] if rows else None
        record("A: DB stores receipt_number=TEST-REC-001", rec_db == "TEST-REC-001", repr(rec_db))
# Payments list search
        h.navigate(cdp, f"{APP_URL}/financial/payments?q=TEST-REC-001")
        h.wait_for(
            cdp,
            f"Array.from(document.querySelectorAll('td a[href]')).some(a => a.getAttribute('href') === '/financial/payments/{payment_id}')",
            timeout=30,
        )
        list_td = h.js(
            cdp,
            f"""
            (() => {{
              const a = Array.from(document.querySelectorAll('td a[href]')).find(
                x => x.getAttribute('href') === '/financial/payments/{payment_id}'
              );
              return a ? a.parentElement.parentElement.querySelector('td').innerText.trim() : null;
            }})()
            """,
        )
        record("A: Payments list displays TEST-REC-001", list_td == "TEST-REC-001", repr(list_td))

        # Generate Receipt / PDF
        pdf_path = verify_receipt_pdf(cdp, payment_id)
        record(
            "A: PDF filename contains TEST-REC-001",
            "TEST-REC-001" in os.path.basename(pdf_path),
            os.path.basename(pdf_path),
        )
        record("A: PDF bytes contain TEST-REC-001", pdf_contains(pdf_path, "TEST-REC-001"))
# ================= B. empty receipt number ============================
        h.navigate(cdp, f"{APP_URL}/bmrs/{bmr_id}?tab=payments")
        h.wait_for(cdp, "document.body.innerText.includes('Record Payment')", timeout=30)
        cdp.listen()
        ok = click_button(cdp, MAIN, "Record Payment")
        record("B: Record Payment opens the wizard (2nd)", ok)
        h.wait_for(cdp, f"({RECORD_SHEET}) !== null", timeout=30)
        h.wait_for(
            cdp,
            f"Array.from(({RECORD_SHEET}).querySelectorAll('label')).some(l => (l.textContent||'').trim() === 'Receipt number')",
            timeout=30,
        )
        run_wizard(cdp, PAY_AMOUNT, receipt="")
        h.wait_for(cdp, "window.location.pathname.startsWith('/financial/payments/')", timeout=40)
        time.sleep(1.0)
        cdp.listen()
        payment2 = h.js(cdp, "window.location.pathname.split('/').filter(Boolean).pop()")
        record("B: redirect to payment detail (2nd)", bool(re.fullmatch(r"[0-9a-f-]{36}", payment2 or "")), payment2)

        rec_val2 = receipt_detail_value(cdp)
        record("B: empty field -> Payment Detail shows an em dash", rec_val2 == "—", repr(rec_val2))
        body2 = h.js(cdp, "document.body.innerText")
        record("B: TEST-REC-001 not on empty payment detail", not body2 or "TEST-REC-001" not in body2)

        rows2 = rest(f"/rest/v1/payments?select=id,receipt_number&id=eq.{payment2}")
        rec_db2 = rows2[0]["receipt_number"] if rows2 else "NO_ROW"
        record("B: DB stores NULL receipt_number", rec_db2 is None, repr(rec_db2))

        # Payments list row for the second payment shows "—".
        h.navigate(cdp, f"{APP_URL}/financial/payments?q={bmr_number}")
        h.wait_for(
            cdp,
            f"Array.from(document.querySelectorAll('td a[href]')).some(a => a.getAttribute('href') === '/financial/payments/{payment2}')",
            timeout=30,
        )
        list_td2 = h.js(
            cdp,
            f"""
            (() => {{
              const a = Array.from(document.querySelectorAll('td a[href]')).find(
                x => x.getAttribute('href') === '/financial/payments/{payment2}'
              );
              return a ? a.parentElement.parentElement.querySelector('td').innerText.trim() : null;
            }})()
            """,
        )
        record("B: Payments list shows em dash for empty receipt", list_td2 == "—", repr(list_td2))

        cdp.listen()
        record("console: no errors during workflow", not cdp.console_errors, "; ".join(cdp.console_errors[:3]))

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