"use client";

import { useActionState, useState, useTransition } from "react";
import { changePasswordAction, signOutOtherSessionsAction } from "@/app/actions/account";
import type { ActionResult } from "@/lib/server/errors";
import { cn } from "@/utils/format";

function Field({
  id,
  label,
  type = "text",
  value,
  onChange,
  minLength,
  autoComplete,
  required,
  hint,
  disabled,
}: {
  id: string;
  label: string;
  type?: string;
  value: string;
  onChange: (v: string) => void;
  minLength?: number;
  autoComplete?: string;
  required?: boolean;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-muted">
        {label}
      </label>
      <input
        id={id}
        name={id}
        type={type}
        autoComplete={autoComplete}
        minLength={minLength}
        required={required}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm text-foreground placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus disabled:opacity-60"
      />
      {hint ? <p className="mt-1 text-[11px] text-muted">{hint}</p> : null}
    </div>
  );
}

function Alert({ tone, children }: { tone: "success" | "danger" | "info"; children: React.ReactNode }) {
  const tones = {
    success: "border-success/30 bg-success-soft text-success",
    danger: "border-danger/30 bg-danger-soft text-danger",
    info: "border-edge bg-surface-muted text-muted",
  } as const;
  return (
    <div role="alert" className={cn("rounded-md border px-3 py-2 text-sm", tones[tone])}>
      {children}
    </div>
  );
}

export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState<ActionResult<undefined> | null, FormData>(
    changePasswordAction,
    null,
  );
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const showSuccess = state && state.ok;
  // Clear the inputs on a successful change so the password is not left in
  // the DOM. The action only completes after a server round trip.
  if (showSuccess && (newPassword !== "" || confirmPassword !== "")) {
    setNewPassword("");
    setConfirmPassword("");
  }

  return (
    <form action={formAction} className="space-y-3">
      <Field
        id="newPassword"
        label="New password"
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        value={newPassword}
        onChange={setNewPassword}
        disabled={pending}
        hint="At least 8 characters."
      />
      <Field
        id="confirmPassword"
        label="Confirm new password"
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        value={confirmPassword}
        onChange={setConfirmPassword}
        disabled={pending}
      />
      {state && !state.ok ? <Alert tone="danger">{state.error.message}</Alert> : null}
      {state && state.ok ? <Alert tone="success">Password updated. Use it the next time you sign in.</Alert> : null}
      <button
        type="submit"
        disabled={pending || newPassword.length < 8 || newPassword !== confirmPassword}
        className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Updating…" : "Update password"}
      </button>
    </form>
  );
}

export function SignOutOtherSessionsButton() {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionResult<{ signedOut: boolean }> | null>(null);

  function onClick() {
    if (!confirm("Sign out all other devices? You will stay signed in here.")) return;
    startTransition(async () => {
      const r = await signOutOtherSessionsAction();
      setResult(r);
    });
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className="rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Signing out…" : "Sign out other devices"}
      </button>
      {result && !result.ok ? <Alert tone="danger">{result.error.message}</Alert> : null}
      {result && result.ok ? (
        <Alert tone="success">All other active sessions have been signed out.</Alert>
      ) : null}
    </div>
  );
}
