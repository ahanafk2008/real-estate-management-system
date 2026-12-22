import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * Session-scoped recovery-grant revocation tests.
 *
 * Explicit logout on Device A must revoke only Device A's grant row
 * (mfa_recovery_grants.user_id + session_id) and must not issue the
 * user-wide revoke RPC that would invalidate Device B's grant.
 */

const mocks = vi.hoisted(() => {
  const serviceBuilder = {
    update: vi.fn(),
    eq: vi.fn(),
    is: vi.fn(),
    then: undefined as
      | ((resolve: (value: { data: null; error: null }) => unknown, reject?: (reason: unknown) => unknown) => unknown)
      | undefined,
  };
  const service = {
    from: vi.fn(),
    rpc: vi.fn(),
  };
  const cookieClient = {
    auth: {
      getClaims: vi.fn(),
    },
  };
  return {
    service,
    serviceBuilder,
    cookieClient,
    createClient: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: mocks.createClient,
}));

vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: vi.fn(() => mocks.service),
}));

describe("mfa recovery grant current-session revocation", () => {
  const calls: Array<[string, ...unknown[]]> = [];
  let updatePayload: Record<string, unknown> | undefined;

  beforeEach(() => {
    calls.length = 0;
    updatePayload = undefined;
    mocks.cookieClient.auth.getClaims.mockReset();
    mocks.createClient.mockReset().mockResolvedValue(mocks.cookieClient);
    mocks.service.from.mockReset();
    mocks.service.rpc.mockReset().mockResolvedValue({ data: 1, error: null });

    const builder = mocks.serviceBuilder;
    builder.then = (resolve, reject) =>
      Promise.resolve({ data: null, error: null }).then(resolve, reject);
    builder.update.mockReset().mockImplementation((payload: Record<string, unknown>) => {
      updatePayload = payload;
      calls.push(["update"]);
      return builder;
    });
    builder.eq.mockReset().mockImplementation((column: string, value: unknown) => {
      calls.push(["eq", column, value]);
      return builder;
    });
    builder.is.mockReset().mockImplementation((column: string, value: unknown) => {
      calls.push(["is", column, value]);
      return builder;
    });
    mocks.service.from.mockReset().mockReturnValue(builder);
  });

  it("updates only the grant bound to the caller's verified session", async () => {
    mocks.cookieClient.auth.getClaims.mockResolvedValue({
      data: { claims: { session_id: "session-A" } },
      error: null,
    });
    const { revokeCurrentSessionRecoveryGrant } = await import("@/lib/server/mfa-grant");

    await revokeCurrentSessionRecoveryGrant("user-1", "explicit_logout");

    expect(mocks.service.from).toHaveBeenCalledWith("mfa_recovery_grants");
    expect(mocks.service.rpc).not.toHaveBeenCalled();
    expect(calls).toEqual([
      ["update"],
      ["eq", "user_id", "user-1"],
      ["eq", "session_id", "session-A"],
      ["is", "consumed_at", null],
      ["is", "revoked_at", null],
    ]);
    expect(updatePayload?.revoked_reason).toBe("explicit_logout");
    expect(typeof updatePayload?.revoked_at).toBe("string");
    // The update must never match another session's active grant.
    expect(calls).not.toContainEqual(["eq", "session_id", "session-B"]);
    expect(calls.some(([op]) => op === "update")).toBe(true);
  });

  it("does nothing when there is no verified session id", async () => {
    mocks.cookieClient.auth.getClaims.mockResolvedValue({ data: null, error: null });
    const { revokeCurrentSessionRecoveryGrant } = await import("@/lib/server/mfa-grant");

    await revokeCurrentSessionRecoveryGrant("user-1", "explicit_logout");

    expect(mocks.service.from).not.toHaveBeenCalled();
    expect(mocks.service.rpc).not.toHaveBeenCalled();
  });

  it("keeps user-wide revocation for security events (password reset / MFA changes)", async () => {
    const { revokeAllRecoveryGrants } = await import("@/lib/server/mfa-grant");

    await revokeAllRecoveryGrants("user-1", "password_reset");

    expect(mocks.service.rpc).toHaveBeenCalledWith("revoke_mfa_recovery_grants", {
      p_user_id: "user-1",
      p_reason: "password_reset",
    });
  });
});
