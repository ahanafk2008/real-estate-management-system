"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptInvitationAction } from "@/app/actions/company";
import { ActionError } from "@/components/ui/input";

/**
 * Client side of the invitation landing page (Batch 4Z Phase 2).
 *
 * Holds ONLY the invitation token (the single credential) — the component has
 * no company_id and no role props, because neither is ever a client concern.
 * authed=false renders the email/password + Google choice; authed=true
 * renders the one-click acceptance panel for a recipient who is already
 * signed in.
 */
export default function InviteAuthChoice({
  token,
  nextPath,
  authed,
  flowError,
}: {
  token: string;
  nextPath: string;
  authed: boolean;
  /** Server-side reason bounced back by the OAuth callback / acceptance. */
  flowError?: string | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [googlePending, setGooglePending] = useState(false);
  const googleInFlightRef = useRef(false);
  // The invited address, if the recipient types it. It is used ONLY as a
  // Google `login_hint` so the account chooser pre-selects it — never as an
  // authorization input (the invitation row decides company and role).
  const [email, setEmail] = useState("");

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        googleInFlightRef.current = false;
        setGooglePending(false);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  function accept() {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await acceptInvitationAction(token);
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        router.replace("/dashboard");
      } catch {
        setError("Unable to reach the server. Please try again.");
      }
    });
  }

  async function startGoogle() {
    if (googleInFlightRef.current || googlePending) return;
    googleInFlightRef.current = true;
    setError(null);
    setGooglePending(true);
    try {
      const { signInWithGoogleAction } = await import("@/app/actions/auth");
      const result = await signInWithGoogleAction(nextPath, email.trim() || undefined);
      if (!result.ok) {
        setError(result.error.message);
        googleInFlightRef.current = false;
        setGooglePending(false);
        return;
      }
      window.location.assign(result.data.url);
    } catch {
      setError("We couldn't start Google sign-in. Please try again.");
      googleInFlightRef.current = false;
      setGooglePending(false);
    }
  }

  if (authed) {
    return (
      <div className="space-y-4">
        {flowError ? <ActionError error={flowError} /> : null}
        {error ? <ActionError error={error} /> : null}
        <button
          type="button"
          onClick={accept}
          disabled={pending}
          className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {pending ? "Joining…" : "Join as staff member"}
        </button>
        <p className="text-center text-xs text-muted">
          Signed in with a different account?{" "}
          <a href="/login" className="font-medium text-foreground hover:underline">
            Sign out and switch
          </a>
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {flowError ? <ActionError error={flowError} /> : null}
      {error ? <ActionError error={error} /> : null}
      <div className="space-y-2">
        <p className="text-sm text-muted">
          Sign up or sign in with the same email to accept this invitation.
        </p>
        <label htmlFor="invite-email" className="sr-only">
          Email
        </label>
        <input
          id="invite-email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm text-foreground placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
        />
        <p className="text-xs text-muted">
          Already part of another workspace? Signing in with that account will not move you — an
          invitation can never transfer an existing membership.
        </p>
      </div>
      <a
        href={`/signup?invite=${encodeURIComponent(token)}`}
        className="block w-full rounded-md bg-accent px-3 py-2 text-center text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
      >
        Create a new account
      </a>
      <a
        href={`/login?invite=${encodeURIComponent(token)}`}
        className="block w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-center text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
      >
        I already have an account
      </a>
      <div className="relative">
        <div className="absolute inset-0 flex items-center" aria-hidden>
          <div className="w-full border-t border-edge" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-background px-2 text-muted">Or</span>
        </div>
      </div>
      <button
        type="button"
        onClick={startGoogle}
        disabled={googlePending}
        className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted disabled:opacity-60"
      >
        {googlePending ? "Redirecting…" : "Continue with Google"}
      </button>
    </div>
  );
}
