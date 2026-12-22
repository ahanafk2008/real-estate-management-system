import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Multi-device session regression tests.
 *
 * Default GoTrue signOut() is GLOBAL and signs out every device on the account.
 * Local cleanup paths (failed sign-in, confirmation callback, explicit
 * logout) must use scope: "local"; explicit logout must revoke only the
 * current session's recovery grant. Password reset is an intentional
 * security event and must keep global session invalidation.
 */

const mocks = vi.hoisted(() => {
  const auth = {
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
    getUser: vi.fn(),
    updateUser: vi.fn(),
  };
  const client = {
    auth,
    from: vi.fn(),
  };
  const cookieStore = {
    set: vi.fn(),
    delete: vi.fn(),
    getAll: vi.fn(),
  };
  return {
    auth,
    client,
    cookieStore,
    revokeAll: vi.fn().mockResolvedValue(undefined),
    revokeCurrent: vi.fn().mockResolvedValue(undefined),
    createClient: vi.fn(),
    hasSatisfiedMfa: vi.fn().mockResolvedValue(true),
    consumeRecoveryGrantAfterVerify: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("react", () => ({
  cache: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
}));

vi.mock("@/lib/server/app-origin", () => ({
  getAppOrigin: vi.fn().mockResolvedValue("http://localhost:3000"),
}));

vi.mock("@/lib/server/auth-redirect", () => ({
  safeAuthNextPath: vi.fn((value?: string) => value ?? "/dashboard"),
}));

vi.mock("@/lib/server/mfa-grant", () => ({
  MFA_RECOVERY_COOKIE_NAME: "rems_mfa_recovery",
  revokeAllRecoveryGrants: mocks.revokeAll,
  revokeCurrentSessionRecoveryGrant: mocks.revokeCurrent,
}));

vi.mock("@/lib/server/mfa", () => ({
  hasSatisfiedMfa: mocks.hasSatisfiedMfa,
  consumeRecoveryGrantAfterVerify: mocks.consumeRecoveryGrantAfterVerify,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: mocks.createClient,
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => mocks.cookieStore),
}));

const PROFILE = {
  id: "user-1",
  full_name: "Test Staff",
  role: "STAFF",
  phone: null,
  is_active: true,
  company_id: "company-1",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  recovery_email: null,
  recovery_email_verified_at: null,
  mfa_enrolled_at: null,
};

function profileQuery(result: { data: unknown; error: unknown }) {
  const builder = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };
  builder.select.mockReturnValue(builder);
  builder.eq.mockReturnValue(builder);
  return builder;
}

describe("multi-device auth session isolation", () => {
  beforeEach(() => {
    mocks.auth.signOut.mockReset().mockResolvedValue({ error: null });
    mocks.auth.getUser.mockReset();
    mocks.auth.updateUser.mockReset();
    mocks.auth.signInWithPassword.mockReset();
    mocks.client.from.mockReset();
    mocks.createClient.mockReset().mockResolvedValue(mocks.client);
    mocks.revokeAll.mockClear();
    mocks.revokeCurrent.mockClear();
    mocks.cookieStore.set.mockReset();
    mocks.cookieStore.delete.mockReset();
    mocks.cookieStore.getAll.mockReset().mockReturnValue([
      { name: "sb-test-auth-token", value: "value" },
      { name: "unrelated-cookie", value: "keep" },
    ]);
  });

  afterEach(() => {
    vi.resetModules();
  });

  it("explicit signOut uses local scope and revokes only the current session grant", async () => {
    mocks.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    const { signOut } = await import("@/lib/server/auth");

    await signOut();

    expect(mocks.auth.signOut).toHaveBeenCalledTimes(1);
    expect(mocks.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mocks.revokeCurrent).toHaveBeenCalledWith("user-1", "explicit_logout");
    expect(mocks.revokeAll).not.toHaveBeenCalled();
  });

  it("explicit signOut still clears the local session cookies when the upstream logout call fails", async () => {
    mocks.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    mocks.auth.signOut.mockRejectedValue(new Error("network down"));
    const { signOut } = await import("@/lib/server/auth");

    await expect(signOut()).resolves.toBeUndefined();
    expect(mocks.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      "rems_mfa_recovery",
      "",
      expect.objectContaining({ maxAge: 0 })
    );
    expect(mocks.cookieStore.delete).toHaveBeenCalledWith("sb-test-auth-token");
    expect(mocks.cookieStore.delete).not.toHaveBeenCalledWith("unrelated-cookie");
  });

  it("explicit signOut still clears local session cookies when getUser fails", async () => {
    mocks.auth.getUser.mockRejectedValue(new Error("auth unreachable"));
    mocks.auth.signOut.mockRejectedValue(new Error("network down"));
    const { signOut } = await import("@/lib/server/auth");

    await expect(signOut()).resolves.toBeUndefined();
    expect(mocks.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mocks.revokeCurrent).not.toHaveBeenCalled();
    expect(mocks.cookieStore.delete).toHaveBeenCalledWith("sb-test-auth-token");
  });

  it("completePasswordReset intentionally revokes all recovery grants and signs out every session", async () => {
    mocks.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    mocks.auth.updateUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    const { completePasswordReset } = await import("@/lib/server/auth");

    await completePasswordReset("NewPassword123!");

    expect(mocks.revokeAll).toHaveBeenCalledWith("user-1", "password_reset");
    expect(mocks.revokeCurrent).not.toHaveBeenCalled();
    expect(mocks.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(mocks.cookieStore.delete).toHaveBeenCalledWith("sb-test-auth-token");
  });

  it("completePasswordReset clears local cookies even if global logout fails", async () => {
    mocks.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    mocks.auth.updateUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    mocks.auth.signOut.mockRejectedValue(new Error("network down"));
    const { completePasswordReset } = await import("@/lib/server/auth");

    await expect(completePasswordReset("NewPassword123!")).resolves.toBeUndefined();
    expect(mocks.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(mocks.cookieStore.delete).toHaveBeenCalledWith("sb-test-auth-token");
  });

  it.each([
    ["profile missing", { data: null, error: null }],
    ["profile inactive", { data: { ...PROFILE, is_active: false }, error: null }],
    ["profile query error", { data: null, error: { code: "500", message: "db unavailable" } }],
  ])("failed sign-in (%s) cleans up only the local session", async (_label, profileResult) => {
    mocks.auth.signInWithPassword.mockResolvedValue({
      data: { user: { id: "user-1" }, session: null },
      error: null,
    });
    mocks.client.from.mockReturnValue(profileQuery(profileResult));
    const { signIn } = await import("@/lib/server/auth");

    await expect(signIn("test.valid@meridian.test", "ValidPass123!")).rejects.toThrow();

    expect(mocks.auth.signOut).toHaveBeenCalledTimes(1);
    expect(mocks.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mocks.revokeAll).not.toHaveBeenCalled();
    expect(mocks.revokeCurrent).not.toHaveBeenCalled();
  });

  it("failed sign-in with no returned user cleans up only locally", async () => {
    mocks.auth.signInWithPassword.mockResolvedValue({
      data: { user: null, session: null },
      error: null,
    });
    const { signIn } = await import("@/lib/server/auth");

    await expect(signIn("test.valid@meridian.test", "ValidPass123!")).rejects.toThrow(
      "Sign-in failed: no user returned."
    );

    expect(mocks.auth.signOut).toHaveBeenCalledTimes(1);
    expect(mocks.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("does not contain any default (global) signOut() calls in auth cleanup paths", () => {
    const files = [
      "lib/server/auth.ts",
      "app/auth/callback/route.ts",
      "app/auth/confirm/route.ts",
    ];
    for (const file of files) {
      const source = readFileSync(path.resolve(process.cwd(), file), "utf8");
      // Any signOut must carry an explicit scope; bare signOut() defaults to global.
      const bareSignOut = /\.auth\.signOut\(\s*\)/g;
      expect(source.match(bareSignOut), `${file} still has a default global signOut()`).toBeNull();
      expect(source).toContain('scope: "local"');
    }
  });

  it("preserves explicit sign-out-other-sessions behavior for account and MFA security actions", () => {
    const accountSource = readFileSync(
      path.resolve(process.cwd(), "app/actions/account.ts"),
      "utf8"
    );
    expect(accountSource).toContain('signOut({ scope: "others" })');

    const mfaSource = readFileSync(path.resolve(process.cwd(), "lib/server/mfa.ts"), "utf8");
    expect(mfaSource.match(/signOut\(\{ scope: "others" \}\)/g)?.length).toBe(2);
  });

  it("proxy does not perform an unused getClaims() round trip", () => {
    const proxySource = readFileSync(path.resolve(process.cwd(), "proxy.ts"), "utf8");
    expect(proxySource).not.toContain(".auth.getClaims()");
  });
});
