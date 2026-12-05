"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { signInAction } from "@/app/actions/auth";

/**
 * GoTrue redirects an expired/already-used email confirmation link back to
 * the site URL with the error in a URL FRAGMENT (e.g.
 * /login#error=access_denied&error_code=otp_expired&error_description=…).
 * Fragments never reach the server, so this is handled client-side here.
 * useSyncExternalStore keeps this hydration-safe (no server/client mismatch,
 * no setState-in-effect).
 */
function subscribeToHash(): () => void {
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
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const linkError = useSyncExternalStore(subscribeToHash, readConfirmationLinkError, getServerSnapshot);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || pending) return;
    inFlightRef.current = true;
    setPending(true);
    setActionError(null);

    const formData = new FormData(event.currentTarget);

    try {
      const result = await signInAction(null, formData);
      if (!result.ok) {
        setActionError(result.error.message);
        inFlightRef.current = false;
        setPending(false);
        return;
      }

      // MFA-aware routing: enrolled users must finish the TOTP challenge;
      // ADMIN accounts without enrollment are sent to the enrollment flow.
      let destination =
        result.data.mfa === "challenge"
          ? "/auth/mfa-challenge"
          : result.data.mfa === "enroll"
            ? "/auth/mfa-enroll"
            : "/dashboard";
      if (inviteToken && destination !== "/dashboard") {
        destination = `${destination}?next=${encodeURIComponent(`/invite?token=${inviteToken}`)}`;
      }

      if (result.data.mfa === "ok" && inviteToken) {
        const { acceptInvitationAction } = await import("@/app/actions/company");
        const acceptResult = await acceptInvitationAction(inviteToken);
        destination = acceptResult.ok
          ? "/dashboard"
          : `/invite?token=${encodeURIComponent(inviteToken)}&accept=blocked`;
      }

      router.replace(destination);
      // The route may have been prefetched while signed out (often as a
      // redirect to /login). Refresh after replacing so server components read
      // the session cookie that the sign-in action just wrote instead of
      // replaying a cached signed-out tree.
      router.refresh();
    } catch {
      setActionError("Unable to reach the server. Please check your connection and try again.");
      inFlightRef.current = false;
      setPending(false);
    }
  }

  const errorMessage = actionError ?? initialError ?? linkError;

  return (
    <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4">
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
