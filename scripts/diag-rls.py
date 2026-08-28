#!/usr/bin/env python3
import json
import time
import urllib.request
import urllib.parse

SUPA = "http://localhost:54321"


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
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]
ANON = ENV["NEXT_PUBLIC_SUPABASE_ANON_KEY"]


def req(method, url, key, data=None, token=None):
    h = {"apikey": key, "Authorization": f"Bearer {token or key}",
         "Content-Type": "application/json",
         "Prefer": "return=representation"}
    r = urllib.request.Request(url, method=method, headers=h)
    if data is not None:
        r.data = json.dumps(data).encode("utf-8")
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"raw": raw}


EMAIL = "diagacc@rems.test"
PASSWORD = "Diag#Pass2026"

# create/clean user
u = None
s, body = req("GET", f"{SUPA}/auth/v1/admin/users?page=1&per_page=200",
              SVC_KEY)
for x in body.get("users", []):
    if x.get("email", "").lower() == EMAIL:
        u = x
        req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{u['id']}", SVC_KEY)
        req("DELETE", f"{SUPA}/auth/v1/admin/users/{u['id']}", SVC_KEY)

s, body = req("POST", f"{SUPA}/auth/v1/admin/users", SVC_KEY,
              data={"email": EMAIL, "password": PASSWORD,
                    "email_confirm": True,
                    "user_metadata": {"full_name": "Diag"}})
uid = body["id"]
req("POST", f"{SUPA}/rest/v1/profiles", SVC_KEY,
    data={"id": uid, "full_name": "Diag", "role": "STAFF", "is_active": True,
          "phone": "111"})

# login via password grant
q = urllib.parse.urlencode({"grant_type": "password",
                            "email": EMAIL, "password": PASSWORD})
r = urllib.request.Request(
    f"{SUPA}/auth/v1/token?grant_type=password",
    data=json.dumps({"email": EMAIL, "password": PASSWORD}).encode(),
    headers={"apikey": ANON, "Content-Type": "application/json"})
with urllib.request.urlopen(r, timeout=20) as resp:
    tok = json.loads(resp.read().decode())
user_token = tok["access_token"]

# attempt update using anon key + user token (authenticated session)
st, body = req("PATCH",
               f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=full_name,phone",
               ANON, data={"full_name": "Diag Updated", "phone": "222"},
               token=user_token)
print("PATCH status:", st)
print("PATCH body:", json.dumps(body)[:500])

# read back via service role
s2, rows = req("GET",
               f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=full_name,phone",
               SVC_KEY)
print("READ back (service role):", json.dumps(rows))

# list policies via service role RPC not available; just report
req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{uid}", SVC_KEY)
req("DELETE", f"{SUPA}/auth/v1/admin/users/{uid}", SVC_KEY)
print("done")
