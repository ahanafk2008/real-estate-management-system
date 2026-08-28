#!/usr/bin/env python3
"""Deployment probe for the email-link password-change feature.

Reads .env.local, probes the live local Supabase stack and prints:
  - GoTrue auth settings relevant to the flow
  - whether pending_password_changes is present in the PostgREST schema
  - anon vs service-role access on that table (RLS check)
No secret values are printed.
"""
import json
import sys
import urllib.request

BASE = "http://localhost:54321"


def load_env(path=".env.local"):
    env = {}
    with open(path, "r", encoding="utf-8-sig") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            env[key.strip()] = value.strip()
    return env


def get(url, headers, expect_json=True):
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = resp.read().decode("utf-8")
            return resp.status, (json.loads(body) if expect_json and body else body)
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(detail)
        except ValueError:
            parsed = detail[:200]
        return err.code, parsed


def main():
    env = load_env()
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", BASE).rstrip("/")
    anon = env["NEXT_PUBLIC_SUPABASE_ANON_KEY"]
    svc = env["SUPABASE_SERVICE_ROLE_KEY"]

    print(f"Supabase URL: {url}")

    # --- GoTrue settings -----------------------------------------------------
    try:
        _, settings = get(f"{url}/auth/v1/settings", {"apikey": anon})
        ext = settings.get("external", {})
        print(
            "GoTrue: email provider={email} | mailer_autoconfirm={auto} | "
            "otp_exp={exp}s | signup disabled={nosignup}".format(
                email=ext.get("email"),
                auto=settings.get("mailer_autoconfirm"),
                exp=settings.get("mailer_otp_exp_length"),
                nosignup=settings.get("disable_signup"),
            )
        )
    except Exception as exc:  # noqa: BLE001
        print(f"GoTrue settings FAILED: {exc}")

    # --- PostgREST schema exposes our table? ---------------------------------
    try:
        _, spec = get(f"{url}/rest/v1/", {"apikey": svc})
        tables = list(spec.get("definitions", {}).keys())
        print(f"PostgREST tables visible: {len(tables)}")
        print(
            "pending_password_changes present in live schema:",
            "pending_password_changes" in tables,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"REST schema probe FAILED: {exc}")

    # --- RLS behaviour on the new table --------------------------------------
    base = f"{url}/rest/v1/pending_password_changes"
    select = "?select=id,user_id,email,expires_at,consumed_at"

    def auth_headers(key):
        return {"apikey": key, "Authorization": f"Bearer {key}"}

    status, body = get(f"{base}{select}", auth_headers(anon))
    print(f"ANON read   -> HTTP {status} rows={len(body) if isinstance(body, list) else body}")

    status, body = get(f"{base}{select}", auth_headers(svc))
    print(f"SERVICE read-> HTTP {status} rows={len(body) if isinstance(body, list) else body}")
    if isinstance(body, list):
        for row in body:
            consumed = row.get("consumed_at") or "null"
            print(
                "  row user={uid}… email={em} expires={ex} consumed={c}".format(
                    uid=str(row.get("user_id"))[:8],
                    em=row.get("email"),
                    ex=row.get("expires_at"),
                    c=consumed,
                )
            )

    # --- RLS write-deny probe (anon must NOT be able to insert) ---------------
    payload = json.dumps({}).encode("utf-8")
    req = urllib.request.Request(
        f"{base}",
        data=payload,
        method="POST",
        headers={
            **auth_headers(anon),
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            print(f"ANON insert -> HTTP {resp.status} (unexpected success!)")
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")[:160]
        print(f"ANON insert -> HTTP {err.code} denied ({detail})")

    return 0


if __name__ == "__main__":
    sys.exit(main())
