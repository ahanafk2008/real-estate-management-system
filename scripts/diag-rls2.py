import json
import uuid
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
ADMIN_TOKEN = SVC_KEY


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

u = None
s, body = req("GET", f"{SUPA}/auth/v1/admin/users?page=1&per_page=200",
              SVC_KEY)
for x in body.get("users", []):
    if x.get("email", "").lower() == EMAIL:
        u = x
        s2, ws = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{u['id']}&select=workspace_id",
                     SVC_KEY)
        if s2 == 200 and ws and ws[0].get("workspace_id"):
            req("DELETE", f"{SUPA}/rest/v1/workspaces?id=eq.{ws[0]['workspace_id']}",
                SVC_KEY)
        req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{u['id']}", SVC_KEY)
        req("DELETE", f"{SUPA}/auth/v1/admin/users/{u['id']}", SVC_KEY)

s, body = req("POST", f"{SUPA}/auth/v1/admin/users", ADMIN_TOKEN,
              data={"email": EMAIL, "password": PASSWORD,
                    "email_confirm": True,
                    "user_metadata": {"full_name": "Diag"}})
uid = body["id"]
wid = str(uuid.uuid4())
req("POST", f"{SUPA}/rest/v1/workspaces", ADMIN_TOKEN,
    data={"id": wid, "owner_id": uid, "name": "Diag Workspace"})
req("POST", f"{SUPA}/rest/v1/profiles", ADMIN_TOKEN,
    data={"id": uid, "full_name": "Diag", "role": "ADMIN",
          "is_active": True, "phone": "111", "workspace_id": wid})

r = urllib.request.Request(
    f"{SUPA}/auth/v1/token?grant_type=password",
    data=json.dumps({"email": EMAIL, "password": PASSWORD}).encode(),
    headers={"apikey": ANON, "Content-Type": "application/json"})
with urllib.request.urlopen(r, timeout=20) as resp:
    tok = json.loads(resp.read().decode())
user_token = tok["access_token"]

st, body = req("PATCH",
               f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=full_name,phone",
               ANON, data={"full_name": "Diag Updated", "phone": "222"},
               token=user_token)
print("PATCH(status,bodycopy):", st, json.dumps(body)[:300])
s2, rows = req("GET",
               f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=full_name,phone",
               ADMIN_TOKEN)
print("READ back:", json.dumps(rows))
req("DELETE", f"{SUPA}/rest/v1/workspaces?id=eq.{wid}", ADMIN_TOKEN)
req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{uid}", ADMIN_TOKEN)
req("DELETE", f"{SUPA}/auth/v1/admin/users/{uid}", ADMIN_TOKEN)
print("done")