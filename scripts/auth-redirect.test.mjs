import assert from "node:assert/strict";
import test from "node:test";

import { safeAuthNextPath } from "../lib/server/auth-redirect.ts";

const INVITE = `/invite?token=${"a".repeat(64)}`;

test("defaults invalid, empty and non-string values to /dashboard", () => {
  for (const value of [undefined, null, 42, {}, "", "   ", "/", "https://evil.example", "//evil.example"]) {
    assert.equal(safeAuthNextPath(value), "/dashboard");
  }
});

test("rejects header/backslash injection and auth-flow loops", () => {
  for (const value of [
    "/dashboard\r\nLocation: https://evil.example",
    "/dashboard\nSet-Cookie: x=y",
    "/\\evil.example",
    "/login",
    "/signup",
    "/forgot-password",
    "/reset-password",
    "/auth",
    "/auth/callback",
    "/auth/mfa-challenge",
    "/auth/mfa-enroll",
    "/dashboard/../login",
  ]) {
    assert.equal(safeAuthNextPath(value), "/dashboard", value);
  }
});

test("accepts real app sections with query strings", () => {
  assert.equal(safeAuthNextPath("/dashboard"), "/dashboard");
  assert.equal(safeAuthNextPath("/properties/123?tab=documents"), "/properties/123?tab=documents");
  assert.equal(safeAuthNextPath("/financial/payments?status=overdue"), "/financial/payments?status=overdue");
  assert.equal(safeAuthNextPath("/account?section=security"), "/account?section=security");
});

test("accepts only the exact invitation shape", () => {
  assert.equal(safeAuthNextPath(INVITE), INVITE);
  assert.equal(safeAuthNextPath(`${INVITE}&role=ADMIN`), "/dashboard");
  assert.equal(safeAuthNextPath(`/invite?token=${"a".repeat(63)}`), "/dashboard");
  assert.equal(safeAuthNextPath(`/invite?token=${"a".repeat(65)}`), "/dashboard");
  assert.equal(safeAuthNextPath("/invite"), "/dashboard");
});

test("rejects unknown sections and oversized values", () => {
  assert.equal(safeAuthNextPath("/not-a-real-section"), "/dashboard");
  assert.equal(safeAuthNextPath("/api/documents/download"), "/dashboard");
  assert.equal(safeAuthNextPath(`/dashboard?x=${"a".repeat(513)}`), "/dashboard");
});
