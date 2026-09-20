"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { verifyRecoveryCodeAction, verifyTotpChallengeAction } from "@/app/actions/mfa";
import type { ActionResult } from "@/lib/server/errors";

const initialState: ActionResult<{ next: string }> | null = null;

type Mode = "totp" | "recovery";

export default function MfaChallengeForm({ factorId, next }: { factorId: string; next: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("totp");
  const [totpState, totpAction, totpPending] = useActionState(verifyTotpChallengeAction, initialState);
  const [recoveryState, recoveryAction, recoveryPending] = useActionState(
    verifyRecoveryCodeAction,
    initialState
  );

  useEffect(() => {
    const target = totpState?.ok ? totpState.data.next : recoveryState?.ok ? recoveryState.data.next : null;
    if (!target) return;
    router.push(target);
    router.refresh();
  }, [totpState, recoveryState, router]);

  const pending = totpPending || recoveryPending;
  const errorMessage =
    mode === "totp"
      ? totpState && !totpState.ok
        ? totpState.error.message
        : null
      : recoveryState && !recoveryState.ok
        ? recoveryState.error.message
        : null;

  return (
    <div className="space-y-4">
      {mode === "totp" ? (
        <form action={totpAction} className="space-y-4">
          <input type="hidden" name="factorId" value={factorId} />
          <input type="hidden" name="next" value={next} />
          <div className="space-y-1">
            <label htmlFor="totp-code" className="block text-sm font-medium text-muted">
              Verification code
            </label>
            <input
              id="totp-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              autoFocus
              required
              className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-center text-lg tracking-[0.4em] text-foreground placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
              placeholder="000000"
            />
          </div>
          {errorMessage ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {totpPending ? "Verifying…" : "Verify"}
          </button>
        </form>
      ) : (
        <form action={recoveryAction} className="space-y-4">
          <input type="hidden" name="next" value={next} />
          <div className="space-y-1">
            <label htmlFor="recovery-code" className="block text-sm font-medium text-muted">
              Recovery code
            </label>
            <input
              id="recovery-code"
              name="code"
              autoComplete="off"
              maxLength={128}
              required
              className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 font-mono text-sm text-foreground placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
              placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
            />
            <p className="text-xs text-muted">Each recovery code works exactly once.</p>
          </div>
          {errorMessage ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {recoveryPending ? "Verifying…" : "Use recovery code"}
          </button>
        </form>
      )}
      <button
        type="button"
        onClick={() => setMode(mode === "totp" ? "recovery" : "totp")}
        className="inline-flex min-h-[28px] items-center text-xs font-medium text-muted hover:text-foreground hover:underline"
      >
        {mode === "totp"
          ? "Lost your device? Use a recovery code"
          : "Use an authenticator code instead"}
      </button>
    </div>
  );
}
