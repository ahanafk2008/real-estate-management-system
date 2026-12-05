"use client";

import { useRef, useState } from "react";
import { requestPasswordResetAction } from "@/app/actions/auth";

export default function ForgotPasswordForm() {
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || pending) return;
    inFlightRef.current = true;
    setPending(true);
    setErrorMessage(null);

    const formData = new FormData(event.currentTarget);
    try {
      const result = await requestPasswordResetAction(null, formData);
      if (!result.ok) {
        setErrorMessage(result.error.message);
        inFlightRef.current = false;
        setPending(false);
        return;
      }
      setSent(true);
    } catch {
      setErrorMessage("Unable to reach the server. Please check your connection and try again.");
    }
    inFlightRef.current = false;
    setPending(false);
  }

  if (sent) {
    // Generic, no-enumeration confirmation: identical whether or not the
    // address belongs to an account.
    return (
      <div className="space-y-4">
        <p role="status" className="text-sm text-foreground">
          If an account exists for that email, we&apos;ve sent a password reset
          link. The link is single-use and expires shortly.
        </p>
        <p className="text-sm text-muted">
          Didn&apos;t get it? Check your spam folder, then try again.
        </p>
        <a
          href="/login"
          className="block w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-center text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
        >
          Back to sign in
        </a>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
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
        {pending ? "Sending reset link…" : "Send reset link"}
      </button>
      <p className="text-center text-sm text-muted">
        Remembered it?{" "}
        <a href="/login" className="font-medium text-foreground hover:underline">
          Sign in
        </a>
      </p>
    </form>
  );
}
