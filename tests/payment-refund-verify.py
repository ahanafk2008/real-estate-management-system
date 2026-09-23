"""
Payment/Refund UI workflow-fix verification (post Phase 8).

Reuses the CDP harness from tests/settlement-runtime-verify.py and the
service-role REST endpoint (read-only) to locate real cases:

  A. ordinary payment on an ACTIVE BMR     -> Edit/Refund still offered
  B. settlement payment on COMPLETED BMR   -> Edit/Refund hidden + explanation,
                                              edit page/refund page explain
  C. ordinary historical payment on COMPLETED BMR -> hidden + explanation
  D. CANCELLED settlement payment          -> "This payment is final"
  F. refund picker filtering               -> ineligible payments not selectable
Console errors are collected throughout.
"""
import importlib.util
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

spec = importlib.util.spec_from_file_location("srv", "tests/settlement-runtime-verify.py")
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]
# API host port from supabase/config.toml [api] (the CLI default 54321 is
# WinNAT-reserved on this machine); derived from the same .env.local entry the
# Next.js app uses instead of hard-coding a port.
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")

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


def load_cases():
    bmrs = rest("/rest/v1/bmr_accounts?select=id,bmr_number,status")
    payments = rest("/rest/v1/payments?select=id,bmr_id,created_at,status,amount,receipt_number,method")
    audits_raw = rest(
        "/rest/v1/audit_logs?select=entity_id,created_at,summary"
        "&entity_type=eq.bmr_accounts&action=eq.STATUS_CHANGE"
    )
    # Client-side summary filter (avoids PostgREST space/quoting quirks).
    audits = [a for a in audits_raw if a.get("summary") == "early settlement completed"]
    bmr_map = {b["id"]: b for b in bmrs}
    settlement_key = {(a["entity_id"], a["created_at"]) for a in audits}
    cases = {"completed_settlement": None, "cancelled_settlement": None,
             "completed_ordinary": None, "active_ordinary": None,
             "ordinary_ambiguous": None}
    for p in payments:
        bmr = bmr_map.get(p["bmr_id"])
        if not bmr:
            continue
        is_settlement = (p["bmr_id"], p["created_at"]) in settlement_key
        if bmr["status"] == "COMPLETED" and p["status"] == "ACTIVE" and is_settlement:
            cases["completed_settlement"] = p
        elif p["status"] == "CANCELLED" and is_settlement:
            cases["cancelled_settlement"] = p
        elif bmr["status"] == "ACTIVE" and p["status"] == "ACTIVE" and not is_settlement:
            cases["active_ordinary"] = p
    # Ordinary historical payment on a COMPLETED BMR. Note: some seed data
    # inserted the historical payment in the SAME transaction as the settlement
    # audit (shared created_at), so the identity key cannot separate them; fall
    # back to any other ACTIVE payment on a COMPLETED BMR and flag ambiguity.
    cs = cases["completed_settlement"]
    for p in payments:
        bmr = bmr_map.get(p["bmr_id"])
        if not bmr or bmr["status"] != "COMPLETED" or p["status"] != "ACTIVE":
            continue
        if cs and p["id"] == cs["id"]:
            continue
        if (p["bmr_id"], p["created_at"]) not in settlement_key:
            cases["completed_ordinary"] = p
            cases["ordinary_ambiguous"] = False
            break
        if cases["completed_ordinary"] is None:
            cases["completed_ordinary"] = p
            cases["ordinary_ambiguous"] = True
    return cases, bmr_map


def goto(cdp, path):
    h.navigate(cdp, h.APP_URL + path)
    time.sleep(1.0)
    cdp.listen()


def has_edit_link(cdp):
    return bool(h.js(cdp, "Array.from(document.querySelectorAll('a')).some(a => a.getAttribute('href')?.endsWith('/edit'))"))


def has_refund_link(cdp):
    return bool(h.js(cdp, "Array.from(document.querySelectorAll('a')).some(a => (a.getAttribute('href')||'').startsWith('/financial/refunds/new?payment='))"))


def body(cdp):
    return h.js(cdp, "document.body.innerText")


def row_texts(cdp):
    """innerText of every table row on the current page."""
    return h.js(cdp, "Array.from(document.querySelectorAll('tbody tr')).map(r => r.innerText)") or []


def picker_results(cdp):
    return h.js(cdp, """
        (() => {
            const ul = Array.from(document.querySelectorAll('ul')).find(u => u.querySelector('button[type="button"]'));
            return ul ? ul.innerText : '';
        })()
    """)


def run_picker_search(cdp, query):
    goto(cdp, "/financial/refunds/new")
    h.wait_for(cdp, "document.querySelector('input[placeholder*=\"Receipt number\"]') !== null")
    h.js(cdp, f"""
        const inp = document.querySelector('input[placeholder*="Receipt number"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, {json.dumps(query)});
        inp.dispatchEvent(new Event('input', {{ bubbles: true }}));
        inp.closest('form').requestSubmit();
    """)
    try:
        h.wait_for(cdp, "document.querySelector('ul') !== null || document.body.innerText.includes('No matching payment')", timeout=15)
    except Exception:
        pass
    time.sleep(1.0)
    cdp.listen()
    return picker_results(cdp) or ""


def main():
    cases, bmr_map = load_cases()
    for name, p in cases.items():
        if not isinstance(p, dict):
            continue
        b = bmr_map[p["bmr_id"]]
        print(f"case {name}: payment {p['id']} bmr={b['bmr_number']}({b['status']}) pay={p['status']} amount={p['amount']}")

    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        h.login(cdp)

        cs = cases.get("completed_settlement")
        co = cases.get("completed_ordinary")
        cx = cases.get("cancelled_settlement")
        ao = cases.get("active_ordinary")

        # ---- B: completed-BMR settlement payment --------------------------
        if cs:
            goto(cdp, f"/financial/payments/{cs['id']}")
            text = body(cdp)
            record("B detail: Edit hidden", not has_edit_link(cdp))
            record("B detail: Refund hidden", not has_refund_link(cdp))
            record("B detail: settlement explanation shown",
                   "Settlement payment" in text and "unavailable while the BMR is completed" in text)
            # Derived-state presentation: the real payment status stays ACTIVE,
            # the BMR status is shown explicitly, and a separate Finalized state
            # row explains that the payment is valid but locked.
            record("B detail: payment status still ACTIVE", "Active" in text)
            record("B detail: BMR status row shown", "BMR status" in text and "Completed" in text)
            record("B detail: derived State Finalized shown",
                   "State" in text and "Finalized" in text)
            record("B detail: finality reason explains locking",
                   "valid" in text and "financial records are frozen" in text)
            record("B detail: settlement indicator shown", "View Settlement" in text)
            record("B detail: no console errors", not cdp.console_errors, "; ".join(cdp.console_errors)[:300])

            goto(cdp, f"/financial/payments/{cs['id']}/edit")
            text = body(cdp)
            record("B edit page: form not rendered", "Settlement payment" in text and "unavailable while the BMR is completed" in text)
            record("B edit page: no console errors", not cdp.console_errors, "; ".join(cdp.console_errors)[:300])

            goto(cdp, f"/financial/refunds/new?payment={cs['id']}")
            text = body(cdp)
            record("B refund page: wizard not rendered", "Refund unavailable" in text and "BMR is Completed" in text)
            record("B refund page: no console errors", not cdp.console_errors, "; ".join(cdp.console_errors)[:300])

        # ---- C: ordinary historical payment on COMPLETED BMR ---------------
        if co:
            goto(cdp, f"/financial/payments/{co['id']}")
            text = body(cdp)
            record("C detail: Edit hidden", not has_edit_link(cdp))
            record("C detail: Refund hidden", not has_refund_link(cdp))
            if cases.get("ordinary_ambiguous"):
                # Seed data shares created_at with the settlement audit, so the
                # existing identity mechanism (correctly used, not re-invented)
                # resolves this payment as the settlement payment too. Either
                # explanation is truthful; actions must be hidden either way.
                ok = ("This BMR is Completed" in text) or \
                     ("Settlement payment" in text and "unavailable while the BMR is completed" in text)
                record("C detail: unavailability explained (seed-ambiguous identity)", ok)
            else:
                record("C detail: completed-BMR explanation (not settlement wording)",
                       "unavailable while the BMR is completed" not in text and "This BMR is Completed" in text)
            # Derived-state presentation applies to EVERY ACTIVE payment on a
            # closed BMR, not just the settlement payment.
            record("C detail: derived State Finalized shown",
                   "State" in text and "Finalized" in text and "financial records are frozen" in text)
            record("C detail: no console errors", not cdp.console_errors, "; ".join(cdp.console_errors)[:300])

        # ---- D: cancelled settlement payment -------------------------------
        if cx:
            goto(cdp, f"/financial/payments/{cx['id']}")
            text = body(cdp)
            record("D detail: Edit hidden", not has_edit_link(cdp))
            record("D detail: Refund hidden", not has_refund_link(cdp))
            record("D detail: final-payment message", "This payment is final" in text)

        # ---- A: ordinary payment on ACTIVE BMR ------------------------------
        if ao:
            goto(cdp, f"/financial/payments/{ao['id']}")
            text = body(cdp)
            record("A detail: Edit still offered", has_edit_link(cdp))
            record("A detail: Refund still offered", has_refund_link(cdp))
            # No "Finalized" state row: an ACTIVE payment on an ACTIVE BMR stays
            # plainly actionable.
            record("A detail: no Finalized state shown", "Finalized" not in text)
            record("A detail: no console errors", not cdp.console_errors, "; ".join(cdp.console_errors)[:300])

            goto(cdp, f"/financial/payments/{ao['id']}/edit")
            record("A edit page: form rendered", bool(h.js(cdp, "document.querySelector('form') !== null")))

        # ---- E: payments list derived-state badges --------------------------
        if cs:
            b = bmr_map[cs["bmr_id"]]
            goto(cdp, f"/financial/payments?q={b['bmr_number']}")
            time.sleep(1.0)
            cdp.listen()
            rows = [r for r in row_texts(cdp) if f"BMR {b['bmr_number']}" in r]
            record("E list: COMPLETED-BMR payments show Active + Finalized badges",
                   len(rows) > 0 and all("Active" in r and "Finalized" in r for r in rows),
                   repr(rows[:3]))
            # The real status filter stays semantically correct: a valid ACTIVE
            # payment still appears under ?status=ACTIVE (never moved to CANCELLED).
            goto(cdp, f"/financial/payments?q={b['bmr_number']}&status=ACTIVE")
            time.sleep(1.0)
            cdp.listen()
            active_rows = [r for r in row_texts(cdp) if f"BMR {b['bmr_number']}" in r]
            record("E list: ACTIVE filter still includes the finalized payment",
                   len(active_rows) > 0 and all("Active" in r for r in active_rows),
                   repr(active_rows[:3]))
            record("E list: no console errors", not cdp.console_errors, "; ".join(cdp.console_errors)[:300])

        if ao:
            b = bmr_map[ao["bmr_id"]]
            goto(cdp, f"/financial/payments?q={b['bmr_number']}")
            time.sleep(1.0)
            cdp.listen()
            rows = [r for r in row_texts(cdp) if f"BMR {b['bmr_number']}" in r]
            # No "Finalized" badge anywhere: every payment of an ACTIVE BMR is
            # plainly actionable (active rows show Active; cancelled/bounced rows
            # keep their own final labels — never "Finalized").
            record("E list: ACTIVE-BMR payments show no Finalized badge",
                   len(rows) > 0 and all("Finalized" not in r for r in rows),
                   repr(rows[:3]))
            record("E list: no console errors", not cdp.console_errors, "; ".join(cdp.console_errors)[:300])

        # ---- F: refund picker filtering -------------------------------------
        if cx and cx.get("receipt_number"):
            got = run_picker_search(cdp, cx["receipt_number"])
            record("F picker: cancelled settlement receipt not selectable", cx["receipt_number"] not in got, repr(got[:120]))
        elif cx:
            b = bmr_map[cx["bmr_id"]]
            got = run_picker_search(cdp, str(b["bmr_number"]))
            record("F picker: reopened BMR shows no cancelled settlement", cx["id"] not in got, repr(got[:120]))

        if cs:
            b = bmr_map[cs["bmr_id"]]
            got = run_picker_search(cdp, str(b["bmr_number"]))
            record("F picker: completed-BMR payments not selectable", got.strip() == "" or "No matching payment" in got, repr(got[:120]))

        if ao:
            b = bmr_map[ao["bmr_id"]]
            got = run_picker_search(cdp, str(b["bmr_number"]))
            record("F picker: ACTIVE-BMR payment still selectable", got.strip() != "", repr(got[:120]))
            record("F picker: no console errors", not cdp.console_errors, "; ".join(cdp.console_errors)[:300])

        failed = [r for r in results if not r[1]]
        print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
        if failed:
            for name, _, detail in failed:
                print(f"FAILED: {name} {detail}")
            sys.exit(1)
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


if __name__ == "__main__":
    if "--probe" in sys.argv:
        chrome = h.launch_chrome()
        cdp = None
        try:
            cdp = h.CDP(h.get_page_ws())
            cdp.send("Runtime.enable")
            cdp.send("Page.enable")
            h.login(cdp)
            goto(cdp, "/financial/refunds/new")
            got = run_picker_search(cdp, "124")
            print("results:", repr(got[:300]))
            print("snippet:", h.js(cdp, "document.body.innerText.includes('No matching payment')"))
            print("errors:", cdp.console_errors)
        finally:
            if cdp:
                cdp.close()
            chrome.terminate()
    else:
        main()


