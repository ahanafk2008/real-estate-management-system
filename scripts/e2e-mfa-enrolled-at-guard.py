#!/usr/bin/env python3
"""
E2E regression proof for the MFA audit fixes (migrations 00063/00064).

Proves, over the REAL PostgREST + GoTrue channels (nothing faked):

  1. (00063) A STAFF account with a VALID JWT (real GoTrue password grant)
     and MFA enabled (marker set through the trusted service-role channel
     exactly like completeTotpEnrollment() does) CANNOT change its
     profiles.mfa_enrolled_at through the `authenticated` channel:
       PATCH /rest/v1/profiles?id=eq.<self>  {"mfa_enrolled_at": null}  -> 4xx
       PATCH /rest/v1/profiles?id=eq.<self>  {"mfa_enrolled_at": <ts>}  -> 4xx
     while the trusted service-role channel used by
     completeTotpEnrollment()/disableMfa() still works (set + clear, 200/204),
     and harmless self-edits (full_name) keep working with the same JWT.
  2. (00064) anon/authenticated lost table privileges on
     public.mfa_recovery_codes: a direct read with the user JWT is rejected
     at the privilege level (4xx) instead of merely RLS-filtered.
  3. (00064) the atomic regeneration RPC mfa_regenerate_recovery_codes
     replaces the whole hashed set in one statement (service_role returns
     10) and is NOT callable by a user JWT (4xx) — no untrusted session can
     forge or wipe a code set.

Uses a temporary, disposable STAFF account that is hard-deleted afterwards.

Run:   python scripts/e2e-mfa-enrolled-at-guard.py
Needs: the local Supabase stack up (http://localhost:54321) and .env.local.
"""
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request

SUPA = "http://localhost:54321"
RUN = int(time.time())
STAFF_EMAIL = f"mfa-guard-staff-{RUN}@rems.test"
STAFF_PASSWORD = "Guard#Pass2026!"
MARKER = "2026-06-01T00:00:00Z"

RESULTS = []


def record(name, ok, detail=""):
    status = "PASS" if ok else "FAIL"
    RESULTS.append((name, status, detail))
    print(f"[{status}] {name}" + (f" - {detail}" if detail else ""))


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
ANON_KEY = ENV["NEXT_PUBLIC_SUPABASE_ANON_KEY"]


def req(method, url, data=None, key=SVC_KEY, jwt=None):
    headers = {"apikey": key, "Content-Type": "application/json"}
    headers["Authorization"] = f"Bearer {jwt or key}"
    r = urllib.request.Request(url, method=method, headers=headers)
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


def rejected_status(s):
    """Guard/privilege rejections arrive as any 4xx from PostgREST."""
    return 400 <= s < 500


def main():
    staff_uid = None
    try:
        # Disposable STAFF account (00062: signups default to STAFF).
        s, body = req("POST", f"{SUPA}/auth/v1/admin/users",
                      data={"email": STAFF_EMAIL, "password": STAFF_PASSWORD,
                            "email_confirm": True,
                            "user_metadata": {"full_name": "MFA Guard E2E"}})
        staff_uid = body.get("id") if s == 200 else None
        record("temp STAFF account created (00062 default STAFF)", bool(staff_uid),
               f"status={s}")
        if not staff_uid:
            sys.exit(1)

        # Trusted channel sets the marker exactly like completeTotpEnrollment()
        # (server-side flows -> service key).
        s, _b = req("PATCH", f"{SUPA}/rest/v1/profiles?id=eq.{staff_uid}",
                    data={"mfa_enrolled_at": MARKER})
        record("trusted service-role channel sets mfa_enrolled_at (enrollment path)",
               s in (200, 204), f"status={s}")

        # Real GoTrue password grant -> VALID staff JWT (aal1).
        s, body = req("POST", f"{SUPA}/auth/v1/token?grant_type=password",
                      data={"email": STAFF_EMAIL, "password": STAFF_PASSWORD},
                      key=ANON_KEY)
        token = (body or {}).get("access_token")
        record("STAFF sign-in (valid JWT via GoTrue password grant)",
               s == 200 and bool(token), f"status={s}")
        if not token:
            sys.exit(1)

        # THE reported HIGH finding: user-controlled mfa_enrolled_at.
        s, _b = req("PATCH", f"{SUPA}/rest/v1/profiles?id=eq.{staff_uid}",
                    data={"mfa_enrolled_at": None}, jwt=token)
        record("STAFF JWT: PATCH mfa_enrolled_at = null REJECTED",
               rejected_status(s), f"status={s}")

        s, _b = req("PATCH", f"{SUPA}/rest/v1/profiles?id=eq.{staff_uid}",
                    data={"mfa_enrolled_at": "2026-06-02T00:00:00Z"}, jwt=token)
        record("STAFF JWT: PATCH mfa_enrolled_at = <ts> REJECTED",
               rejected_status(s), f"status={s}")

        # The guard is column-aware: harmless self-edits keep working.
        s, _b = req("PATCH", f"{SUPA}/rest/v1/profiles?id=eq.{staff_uid}",
                    data={"full_name": "MFA Guard E2E Renamed"}, jwt=token)
        record("STAFF JWT: harmless self-edit still allowed (column-aware guard)",
               s in (200, 204), f"status={s}")

        s, rows = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{staff_uid}&select=mfa_enrolled_at",
                      jwt=token)
        marker_value = str(rows[0].get("mfa_enrolled_at") or "") if s == 200 and rows else ""
        marker_intact = marker_value.startswith("2026-06-01")
        record("marker unchanged after rejected attempts", marker_intact,
               f"status={s} marker={marker_value!r}")

        # (00064) untrusted channels lost table privileges on the code hashes.
        s, _b = req("GET", f"{SUPA}/rest/v1/mfa_recovery_codes?user_id=eq.{staff_uid}&select=id",
                    jwt=token)
        record("STAFF JWT: direct read of mfa_recovery_codes REJECTED (00064 revoke)",
               rejected_status(s), f"status={s}")

        # (00064) the regeneration RPC is service-role only.
        hashes = [hashlib.sha256(f"GUARD-E2E-CODE-{i}".encode()).hexdigest() for i in range(10)]
        s, body = req("POST", f"{SUPA}/rest/v1/rpc/mfa_regenerate_recovery_codes",
                      data={"p_user_id": staff_uid, "p_code_hashes": hashes}, jwt=token)
        record("STAFF JWT: atomic regeneration RPC NOT callable (service-role only)",
               rejected_status(s), f"status={s}")

        s, body = req("POST", f"{SUPA}/rest/v1/rpc/mfa_regenerate_recovery_codes",
                      data={"p_user_id": staff_uid, "p_code_hashes": hashes})
        rpc_count = body if isinstance(body, int) else (body or {}).get("count")
        record("service_role: atomic regeneration RPC returns the full set (10)",
               s in (200, 201) and rpc_count == 10, f"status={s} count={rpc_count}")

        s, rows = req("GET", f"{SUPA}/rest/v1/mfa_recovery_codes?user_id=eq.{staff_uid}&select=id&used_at=is.null")
        stored = len(rows) if s == 200 and isinstance(rows, list) else -1
        record("service_role: whole hashed set stored after atomic RPC (10 rows)",
               stored == 10, f"status={s} rows={stored}")

        # Trusted channel still clears the marker exactly like disableMfa().
        s, _b = req("PATCH", f"{SUPA}/rest/v1/profiles?id=eq.{staff_uid}",
                    data={"mfa_enrolled_at": None})
        record("trusted service-role channel clears mfa_enrolled_at (disable path)",
               s in (200, 204), f"status={s}")

    finally:
        if staff_uid:
            req("DELETE", f"{SUPA}/rest/v1/mfa_recovery_codes?user_id=eq.{staff_uid}")
            req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{staff_uid}")
            for _ in range(3):
                s, _b = req("DELETE", f"{SUPA}/auth/v1/admin/users/{staff_uid}")
                if s == 200:
                    break
                time.sleep(0.5)
            print(f"[cleanup] deleted temp user {staff_uid}")

    failed = [r for r in RESULTS if r[1] == "FAIL"]
    print()
    print(f"TOTAL={len(RESULTS)} PASS={len(RESULTS) - len(failed)} FAIL={len(failed)}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()

