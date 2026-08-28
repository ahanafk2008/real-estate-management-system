"use client";

import { useActionState } from "react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { completePasswordResetAction } from "@/app/actions/auth";
import type { ActionResult } from "@/lib/server/errors";
import PasswordField from "@/components/auth/PasswordField";

const initialState: ActionResult<undefined> | null = null;

interface FieldErrors {
  password?: string;
  confirmPassword?: string;
}

export default function ResetPasswordForm() {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(
    completePasswordResetAction,
    initialState
  );
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  useEffect(() => {
    if (state?.ok) {
      // The server signed out the recovery session; navigating now makes the
      // login page read the cleared session cookies.
      router.push("/login?reset=1");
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
      event.preventDefault();
    }
  }

  const errorMessage = state && !state.ok ? state.error.message : null;

  return (
    <form action={formAction} onSubmit={handleSubmit} className="space-y-4">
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
        {pending ? "Updating password…" : "Update password"}
      </button>
    </form>
  );
}
