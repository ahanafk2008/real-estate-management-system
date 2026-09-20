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

export default function LoginForm({
  initialError,
  inviteToken,
}: {
  initialError: string | null;
  /**
   * Batch 4Z Phase 2: the invitation credential when sign-in was reached from
   * an invitation link. After a successful sign-in the invitation is accepted
   * through the Phase 1 RPC (server-side re-validated; the invitation row —
   * never this URL — decides company + STAFF role).
   */
  inviteToken?: string | null;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(signInAction, initialState);
  const linkError = useSyncExternalStore(subscribeToHash, readConfirmationLinkError, getServerSnapshot);

  useEffect(() => {
    if (!state?.ok) return;
    // MFA-aware routing: enrolled users must finish the TOTP challenge;
    // ADMIN accounts without enrollment are sent to the enrollment flow.
    // An invitation pending after authentication rides in the same-origin
    // `next` of the challenge, so the invite page reappears once the second
    // factor is verified and its acceptance panel completes the join.
    let destination =
      state.data.mfa === "challenge"
        ? "/auth/mfa-challenge"
        : state.data.mfa === "enroll"
          ? "/auth/mfa-enroll"
          : "/dashboard";
    if (inviteToken && destination !== "/dashboard") {
      destination = `${destination}?next=${encodeURIComponent(`/invite?token=${inviteToken}`)}`;
    }
    if (state.data.mfa !== "ok") {
      router.push(destination);
      router.refresh();
      return;
    }
    if (!inviteToken) {
      router.push(destination);
      router.refresh();
      return;
    }
    // Signed in without MFA and an invitation is pending: accept it, then
    // enter the app. The invitation is authoritative for company + role and
    // the RPC re-validates it, so a failure here always means this invitation
    // cannot be accepted by this account (expired / revoked / already used /
    // already a member elsewhere). Instead of swallowing the reason, send the
    // recipient to the invitation page, which shows the exact server-side
    // state.
    let cancelled = false;
    (async () => {
      const { acceptInvitationAction } = await import("@/app/actions/company");
      const result = await acceptInvitationAction(inviteToken);
      if (cancelled) return;
      router.push(
        result.ok ? "/dashboard" : `/invite?token=${encodeURIComponent(inviteToken)}&accept=blocked`
      );
      router.refresh();
    })();
    return () => {
      cancelled = true;
    };
  }, [state, router, inviteToken]);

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
            className="inline-flex min-h-[28px] items-center text-xs font-medium text-muted hover:text-foreground hover:underline"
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