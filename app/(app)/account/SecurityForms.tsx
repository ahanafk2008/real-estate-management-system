"use client";

import { useActionState, useState } from "react";
import { changePasswordAction, signOutOtherSessionsAction } from "@/app/actions/account";
import type { ActionResult } from "@/lib/server/errors";

export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState<ActionResult<undefined> | null, FormData>(
    changePasswordAction,
    null,
  );
  const [confirm, setConfirm] = useState("");

  return (
    <form action={formAction} className="space-y-3">
      <div className="space-y-1">
        <label htmlFor="newPassword" className="block text-xs font-medium text-muted">
          New password
        </label>
        <input
          id="newPassword"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm text-foreground focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
        />
      </div>
      <div className="space-y-1">
        <label htmlFor="confirmPassword" className="block text-xs font-medium text-muted">
          Confirm new password
        </label>
        <input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm text-foreground focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
        />
      </div>
      {state && !state.ok ? (
        <p role="alert" className="text-sm text-danger">
          {state.error.message}
        </p>
      ) : null}
      {state && state.ok ? (
        <p role="status" className="text-sm text-success">
          Password updated.
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-60"
      >
        {pending ? "Updating…" : "Update password"}
      </button>
    </form>
  );
}

export function SignOutOtherSessionsButton() {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult<{ signedOut: boolean }> | null>(null);

  async function onClick() {
    if (!confirm("Sign out all other devices? You will stay signed in here.")) return;
    setPending(true);
    setResult(null);
    const r = await signOutOtherSessionsAction();
    setResult(r);
    setPending(false);
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className="rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted disabled:opacity-60"
      >
        {pending ? "Signing out…" : "Sign out other devices"}
      </button>
      {result && !result.ok ? (
        <p role="alert" className="text-sm text-danger">
          {result.error.message}
        </p>
      ) : null}
      {result && result.ok ? (
        <p role="status" className="text-sm text-success">
          Other devices have been signed out.
        </p>
      ) : null}
    </div>
  );
}
