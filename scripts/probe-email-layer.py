#!/usr/bin/env python3
"""Protocol-layer isolation probes for the password-change flow."""
import json
import os
import sys
import time
import urllib.request
import urllib.error

SUPA = "http://localhost:54321"
INBUCKET = "http://localhost:54324"


def load_env(path=".env.local"):
    env = {}
    with open(path, "r", encoding="utf-8-sig") as fh:
        for line in fh:
            line = line.strip()
            if line and "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    return env


ENV = load_env()
SVC = ENV["SUPABASE_SERVICE_ROLE_KEY"]
ANON = ENV["NEXT_PUBLIC_SUPABASE_ANON_KEY"]


def call(method, url, payload=None, key=ANON, extra_q=""):
    r = urllib.request.Request(url + extra_q, method=method,
                               data=json.dumps(payload).encode()
                               if payload else None,
                               headers={"apikey": key, "Authorization": f"Bearer {key}",
                                        "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            return resp.status, json.loads(resp.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"raw": raw[:300]}


def hcall(method, url):
    r = urllib.request.Request(url, method=method)
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode())
        except Exception:  # noqa: BLE001
            return e.code, {}


def main():
    email = "probe@rems.test"
    pw = "ProbePass#123"

    # ensure isolated user exists
    st, users = hcall("GET", f"{SUPA}/auth/v1/admin/users?page=1&per_page=200")
    uid = next((u["id"] for u in users.get("users", [])
                if u.get("email") == email), None)
    if uid:
        call("DELETE", f"{SUPA}/auth/v1/admin/users/{uid}", key=SVC)
    st, created = call("POST", f"{SUPA}/auth/v1/admin/users",
                       data={"email": email, "password": pw, "email_confirm": True},
                       key=SVC)
    print(f"[user] create -> {st}")
    st, prof = call("POST", f"{SUPA}/rest/v1/profiles",
                    data={"id": created["id"], "full_name": "Probe",
                          "role": "STAFF", "is_active": True}, key=SVC)
    print(f"[profile] insert -> {st}")

    # old password must authenticate
    st, tok = call("POST", f"{SUPA}/auth/v1/token?grant_type=password",
                   data={"email": email, "password": pw})
    print(f"[grant old] {st}")

    # password recovery request exactly like supabase-js resetPasswordForEmail
    st, rec = call(
        "POST",
        f"{SUPA}/auth/v1/recover",
        payload={"email": email},
        extra_q="?redirect_to=http%3A%2F%2Flocalhost%3A3000%2Fauth%2Fpassword-verify",
    )
    print(f"[recover] {st} {json.dumps(rec)[:200]}")

    time.sleep(2)

    # hunt for the mail across plausible Inbucket mailbox names
    for mbx in ("probe", "probe@rems.test", "probe@remstest"):
        st, msgs = hcall("GET", f"{INBUCKET}/api/v1/mailbox/{urllib.request.quote(mbx)}")
        print(f"[inbucket '{mbx}'] {st} count={len(msgs) if isinstance(msgs, list) else '-'}")
        if isinstance(msgs, list) and msgs:
            m = msgs[0]
            st2, full = hcall("GET", f"{INBUCKET}/api/v1/mailbox/{mbx}/{m['id']}")
            blob = json.dumps(full)
            print(f"          subject={full.get('subject')!r}")
            print(f"          contains app redirect: "
                  f"{'password-verify' in blob}")
            idx = blob.find("/auth/password-verify")
            if idx == -1:
                idx = blob.find("/verify")
            print(f"          snippet: {blob[max(0, idx-140):idx+180]}")
            break

    # cleanup
    call("DELETE", f"{SUPA}/auth/v1/admin/users/{created['id']}", key=SVC)
    print("[cleanup] done")


if __name__ == "__main__":
    main()
