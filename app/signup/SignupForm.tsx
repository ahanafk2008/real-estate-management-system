"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signUpAction } from "@/app/actions/auth";
import PasswordField from "@/components/auth/PasswordField";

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
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmedEmail, setConfirmedEmail] = useState<string | null>(null);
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
    const formData = new FormData(event.currentTarget);

    try {
      const result = await signUpAction(null, formData);
      if (!result.ok) {
        setActionError(result.error.message);
        inFlightRef.current = false;
        setPending(false);
        return;
      }
      if (result.data.ready) {
        router.replace("/dashboard");
        return;
      }
      setConfirmedEmail(result.data.email);
      inFlightRef.current = false;
      setPending(false);
    } catch {
      setActionError("Unable to reach the server. Please check your connection and try again.");
      inFlightRef.current = false;
      setPending(false);
    }
  }

  // Clear "Check your email" state: the account exists but is NOT confirmed
  // and cannot sign in until the emailed link is opened. No session was
  // created and the form is replaced so nothing looks auto-logged-in.
  if (confirmedEmail) {
    return (
      <div className="w-full space-y-4">
        <div className="rounded-md border border-edge bg-surface p-4 space-y-2">
          <p role="status" className="text-sm font-medium text-foreground">
            Check your email
          </p>
          <p className="text-sm text-muted">
            We sent a confirmation link to{" "}
            <span className="font-medium text-foreground">{confirmedEmail}</span>. Open it to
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
    <form onSubmit={handleSubmit} className="space-y-4">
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
        {pending ? "Creating account…" : "Create account"}
      </button>
    </form>
  );
}
