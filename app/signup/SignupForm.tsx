"use client";

import { useActionState } from "react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { signUpAction } from "@/app/actions/auth";
import type { ActionResult } from "@/lib/server/errors";
import PasswordField from "@/components/auth/PasswordField";

const initialState: ActionResult<{ ready: boolean; email: string }> | null = null;

interface FieldErrors {
  password?: string;
  confirmPassword?: string;
}

interface SignupFormProps {
  /**
   * Batch 4Z Phase 2: present only when the signup page was reached through
   * an ADMIN-issued staff invitation. The token is the ONLY extra credential;
   * there is still no company selector, no company id field and no role
   * selector — the invitation row decides company + STAFF role server-side.
   */
  invited?: boolean;
  invitationToken?: string;
}

export default function SignupForm({ invited, invitationToken }: SignupFormProps) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(signUpAction, initialState);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  useEffect(() => {
    if (state?.ok && state.data.ready) {
      router.push("/dashboard");
      router.refresh();
    }
  }, [state, router]);

  function validate(pw: string, confirmPw: string): FieldErrors {
    const errors: FieldErrors = {};
    if (pw.length < 8) {
      errors.password = "Password must be at least 8 characters.";
    }
    if (confirmPw !== pw) {
      errors.confirmPassword = "Passwords do not match.";
    }
    return errors;
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    const errors = validate(password, confirmPassword);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      // Block submission; the inline errors below the fields explain why.
      event.preventDefault();
    }
  }

  const errorMessage = state && !state.ok ? state.error.message : null;
  const needsConfirmation = !!state?.ok && !state.data.ready;

  // Clear "Check your email" state: the account exists but is NOT confirmed
  // and cannot sign in until the emailed link is opened. No session was
  // created and the form is replaced so nothing looks auto-logged-in.
  if (needsConfirmation) {
    return (
      <div className="w-full space-y-4">
        <div className="rounded-md border border-edge bg-surface p-4 space-y-2">
          <p role="status" className="text-sm font-medium text-foreground">
            Check your email
          </p>
          <p className="text-sm text-muted">
            We sent a confirmation link to{" "}
            <span className="font-medium text-foreground">{state.data.email}</span>. Open it to
            activate your account.
          </p>
          <p className="text-xs text-muted">
            Until you confirm, sign-in attempts will be declined. The link expires after a short
            period; if it does, sign up again with the same email to receive a new one.
          </p>
        </div>
        <a
          href="/login"
          className="block w-full rounded-md bg-accent px-3 py-2 text-center text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
        >
          Back to sign in
        </a>
      </div>
    );
  }

  return (
    <form action={formAction} onSubmit={handleSubmit} className="space-y-4">
      {invited && invitationToken ? (
        <input type="hidden" name="invite" value={invitationToken} />
      ) : null}
      <div className="space-y-1">
        <label htmlFor="fullName" className="block text-sm font-medium text-muted">
          Full name
        </label>
        <input
          id="fullName"
          name="fullName"
          type="text"
          autoComplete="name"
          required
          maxLength={200}
          className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm text-foreground placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
        />
      </div>
      <div className="space-y-1">
        <label htmlFor="email" className="block text-sm font-medium text-muted">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm text-foreground placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
        />
      </div>
      <PasswordField
        id="password"
        name="password"
        label="Password"
        value={password}
        onChange={(value) => {
          setPassword(value);
          if (fieldErrors.password) {
            setFieldErrors(validate(value, confirmPassword));
          }
        }}
        autoComplete="new-password"
        hint="At least 8 characters."
        error={fieldErrors.password}
      />
      <PasswordField
        id="confirmPassword"
        name="confirmPassword"
        label="Confirm password"
        value={confirmPassword}
        onChange={(value) => {
          setConfirmPassword(value);
          if (fieldErrors.confirmPassword) {
            setFieldErrors(validate(password, value));
          }
        }}
        autoComplete="new-password"
        hint="Re-enter the same password."
        error={fieldErrors.confirmPassword}
      />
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
        {pending ? "Creating account…" : "Create account"}
      </button>
    </form>
  );
}
