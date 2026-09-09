"use client";

import { useActionState, useSyncExternalStore } from "react";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { signInAction } from "@/app/actions/auth";
import type { ActionResult } from "@/lib/server/errors";

const initialState: ActionResult<{ role: string; mfa: string }> | null = null;

/**
 * GoTrue redirects an expired/already-used email confirmation link back to
 * the site URL with the error in a URL FRAGMENT (e.g.
 * /login#error=access_denied&error_code=otp_expired&error_description=…).
 * Fragments never reach the server, so this is handled client-side here.
 * useSyncExternalStore keeps this hydration-safe (no server/client mismatch,
 * no setState-in-effect).
 */
function subscribeToHash(): () => void {
  // The fragment is fixed for the lifetime of the page here; nothing to
  // subscribe to. A no-op subscribe keeps the snapshot read-only and lazy.
  // (A zero-arg subscribe is assignable to useSyncExternalStore's expected
  // (onStoreChange: () => void) => () => void signature.)
  return () => {};
}

function readConfirmationLinkError(): string | null {
  if (typeof window === "undefined" || !window.location.hash) return null;
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const code = params.get("error_code");
  const description = params.get("error_description") ?? "";
  if (code === "otp_expired" || description.toLowerCase().includes("invalid or has expired")) {
    return "Your email confirmation link is invalid or has expired. If your account was already confirmed, sign in below; otherwise sign up again.";
  }
  return null;
}

function getServerSnapshot(): string | null {
  return null;
}

export default function LoginForm({ initialError }: { initialError: string | null }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(signInAction, initialState);
  const linkError = useSyncExternalStore(subscribeToHash, readConfirmationLinkError, getServerSnapshot);

  useEffect(() => {
    if (!state?.ok) return;
    // MFA-aware routing: enrolled users must finish the TOTP challenge;
    // ADMIN accounts without enrollment are sent to the enrollment flow.
    const destination =
      state.data.mfa === "challenge"
        ? "/auth/mfa-challenge"
        : state.data.mfa === "enroll"
          ? "/auth/mfa-enroll"
          : "/dashboard";
    router.push(destination);
    router.refresh();
  }, [state, router]);

  const errorMessage =
    (state && !state.ok ? state.error.message : null) ?? initialError ?? linkError;

  return (
    <form action={formAction} className="w-full max-w-sm space-y-4">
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
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label htmlFor="password" className="block text-sm font-medium text-muted">
            Password
          </label>
          <a
            href="/forgot-password"
            className="text-xs font-medium text-muted hover:text-foreground hover:underline"
          >
            Forgot password?
          </a>
        </div>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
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
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}