"use client";

import { useActionState, useRef, useState, useSyncExternalStore } from "react";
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

interface ActionState {
  error: string | null;
  data?: { role: string; mfa: string };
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
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inFlightRef = useRef(false);
  const linkError = useSyncExternalStore(subscribeToHash, readConfirmationLinkError, getServerSnapshot);

  async function handleSubmit(
    prevState: ActionState,
    formData: FormData
  ): Promise<ActionState> {
    if (inFlightRef.current) return prevState;
    inFlightRef.current = true;
    setIsSubmitting(true);
    setActionError(null);

    try {
      const result = await signInAction(prevState, formData);

      if (!result.ok) {
        inFlightRef.current = false;
        setIsSubmitting(false);
        const errorMessage = result.error?.message ?? "Sign-in failed";
        setActionError(errorMessage);
        return { error: errorMessage };
      }

      const { role, mfa } = result.data!;

      // MFA-aware routing: enrolled users must finish the TOTP challenge;
      // ADMIN accounts without enrollment are sent to the enrollment flow.
      let destination: string;
      if (mfa === "challenge") {
        destination = "/auth/mfa-challenge";
      } else if (mfa === "enroll") {
        destination = "/auth/mfa-enroll";
      } else {
        destination = "/dashboard";
      }

      if (inviteToken && destination !== "/dashboard") {
        destination = `${destination}?next=${encodeURIComponent(`/invite?token=${inviteToken}`)}`;
      }

      if (mfa === "ok" && inviteToken) {
        const { acceptInvitationAction } = await import("@/app/actions/company");
        const acceptResult = await acceptInvitationAction(inviteToken);
        destination = acceptResult.ok
          ? "/dashboard"
          : `/invite?token=${encodeURIComponent(inviteToken)}&accept=blocked`;
      }

      inFlightRef.current = false;
      setIsSubmitting(false);
      router.replace(destination);
      router.refresh();

      // Return success state (navigation will happen, but this satisfies the type)
      return { error: null, data: { role, mfa } };
    } catch {
      inFlightRef.current = false;
      setIsSubmitting(false);
      const errorMessage = "Unable to reach the server. Please check your connection and try again.";
      setActionError(errorMessage);
      return { error: errorMessage };
    }
  }

  const [formState, formAction] = useActionState(handleSubmit, { error: null });

  const errorMessage = formState.error ?? actionError ?? initialError ?? linkError;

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
        disabled={isSubmitting}
        className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-60"
      >
        {isSubmitting ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}