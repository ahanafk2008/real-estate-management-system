"use client";

import { useRef, useState } from "react";
import { completePasswordResetAction } from "@/app/actions/auth";
import PasswordField from "@/components/auth/PasswordField";

interface FieldErrors {
  password?: string;
  confirmPassword?: string;
}

export default function ResetPasswordForm() {
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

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

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || pending) return;

    const errors = validate(password, confirmPassword);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    inFlightRef.current = true;
    setPending(true);
    setActionError(null);

    try {
      const result = await completePasswordResetAction(null, new FormData(event.currentTarget));
      if (result && !result.ok) {
        setActionError(result.error.message);
        inFlightRef.current = false;
        setPending(false);
      }
      // On success, completePasswordResetAction calls redirect("/login?reset=1").
    } catch (error) {
      // Next.js redirect() throws a special NEXT_REDIRECT error on the server
      // which Next's client router handles internally when called via form action,
      // OR when awaited directly, Next intercepts the redirect response. Only
      // surface genuine network/unexpected failures.
      if (
        error &&
        typeof error === "object" &&
        "digest" in error &&
        typeof (error as { digest?: unknown }).digest === "string" &&
        ((error as { digest: string }).digest).startsWith("NEXT_REDIRECT")
      ) {
        throw error;
      }
      setActionError("Unable to reach the server. Please check your connection and try again.");
      inFlightRef.current = false;
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <PasswordField
        id="newPassword"
        name="password"
        label="New password"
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
        id="confirmNewPassword"
        name="confirmPassword"
        label="Confirm new password"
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
      {actionError ? (
        <p role="alert" className="text-sm text-danger">
          {actionError}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-60"
      >
        {pending ? "Updating password…" : "Update password"}
      </button>
    </form>
  );
}
