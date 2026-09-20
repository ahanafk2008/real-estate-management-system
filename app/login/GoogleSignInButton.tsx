"use client";

import { useState } from "react";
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

  async function onClick() {
    setPending(true);
    setError(null);
    const result = await signInWithGoogleAction(
      inviteToken ? `/invite?token=${encodeURIComponent(inviteToken)}` : undefined
    );
    if (result.ok) {
      window.location.href = result.data.url;
      return;
    }
    setError(result.error.message);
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
