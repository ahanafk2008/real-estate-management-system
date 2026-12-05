"use client";

import { useEffect, useRef, useState } from "react";
import { signInWithGoogleAction } from "@/app/actions/auth";

export default function GoogleSignInButton({
  inviteToken,
}: {
  /**
   * Batch 4Z Phase 2: the invitation credential when Google sign-in was
   * reached from an invitation link. It survives the OAuth round trip inside
   * the same-origin callback `next` path and is re-validated by the Phase 1
   * RPC after the session exists — Google metadata never decides membership.
   */
  inviteToken?: string | null;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  // If the browser restores this page from bfcache (e.g. user clicked Back
  // after starting Google OAuth), clear the "Redirecting…" pending state.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        inFlightRef.current = false;
        setPending(false);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  async function onClick() {
    if (inFlightRef.current || pending) return;
    inFlightRef.current = true;
    setPending(true);
    setError(null);

    try {
      const result = await signInWithGoogleAction(
        inviteToken ? `/invite?token=${encodeURIComponent(inviteToken)}` : undefined
      );
      if (result.ok && result.data?.url) {
        window.location.assign(result.data.url);
        return;
      }
      setError(result.ok ? "Google sign-in could not be started." : result.error.message);
    } catch {
      setError("Unable to reach the server. Please check your connection and try again.");
    }

    inFlightRef.current = false;
    setPending(false);
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted disabled:opacity-60"
      >
        {pending ? "Redirecting…" : "Continue with Google"}
      </button>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
