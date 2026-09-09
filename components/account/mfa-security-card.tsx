"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { disableMfaAction, regenerateRecoveryCodesAction } from "@/app/actions/mfa";
import type { ActionResult } from "@/lib/server/errors";

const regenerateInitial: ActionResult<{ recoveryCodes: string[] }> | null = null;
const disableInitial: ActionResult<undefined> | null = null;

export interface MfaSecurityCardProps {
  enrolled: boolean;
  /** GoTrue factor id of the verified TOTP factor (null if inconsistent). */
  factorId: string | null;
  recoveryCodesRemaining: number;
}

type Panel = "none" | "regenerate" | "disable";

/**
 * MFA management inside the account Privacy & Security section. Destructive
 * actions (regenerate recovery codes, disable MFA) each require a fresh TOTP
 * verification — enforced server-side in lib/server/mfa.ts.
 */
export function MfaSecurityCard({ enrolled, factorId, recoveryCodesRemaining }: MfaSecurityCardProps) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>("none");
  const [regenerateState, regenerateFormAction, regeneratePending] = useActionState(
    regenerateRecoveryCodesAction,
    regenerateInitial
  );
  const [disableState, disableFormAction, disablePending] = useActionState(
    disableMfaAction,
    disableInitial
  );
  const [copied, setCopied] = useState(false);

  // A completed disable re-renders the server components (status flips to
  // "not enabled", counts reset).
  useEffect(() => {
    if (disableState?.ok) router.refresh();
  }, [disableState, router]);

  const newCodes = regenerateState?.ok ? regenerateState.data.recoveryCodes : null;

  async function copyCodes(codes: string[]) {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable; codes remain visible on screen.
    }
  }

  function downloadCodes(codes: string[]) {
    const blob = new Blob(
      [`REMS MFA recovery codes\nGenerated ${new Date().toISOString()}\n\n${codes.join("\n")}\n`],
      { type: "text/plain" }
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "rems-recovery-codes.txt";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="rounded-md border border-edge bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
        <div>
          <p className="text-sm font-medium text-foreground">Two-factor authentication</p>
          <p className="mt-0.5 text-xs text-muted">
            {enrolled
              ? `Enabled. A TOTP code is required at sign-in. Recovery codes remaining: ${recoveryCodesRemaining}.`
              : "Require a one-time code from an authenticator app (TOTP) when signing in."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {enrolled ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={factorId === null}
                onClick={() => setPanel(panel === "regenerate" ? "none" : "regenerate")}
              >
                Regenerate codes
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={factorId === null}
                onClick={() => setPanel(panel === "disable" ? "none" : "disable")}
              >
                Disable
              </Button>
            </>
          ) : (
            <Link
              href="/auth/mfa-enroll"
              className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
            >
              Set up now
            </Link>
          )}
        </div>
      </div>

      {factorId === null && enrolled ? (
        <div className="border-t border-edge-soft px-4 py-3 text-xs text-danger sm:px-5">
          No verified authenticator factor was found on your session. Contact an
          administrator if this persists.
        </div>
      ) : null}

      {panel === "regenerate" && factorId !== null && !newCodes ? (
        <form action={regenerateFormAction} className="space-y-2 border-t border-edge-soft px-4 py-4 sm:px-5">
          <input type="hidden" name="factorId" value={factorId} />
          <p className="text-xs text-muted">
            Generating a new set invalidates ALL existing recovery codes. Confirm
            with a current 6-digit code from your authenticator.
          </p>
          <input
            name="code"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            required
            autoComplete="one-time-code"
            className="w-40 rounded-md border border-edge-strong bg-background px-3 py-2 text-center text-lg tracking-[0.3em] text-foreground placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
            placeholder="000000"
          />
          {regenerateState && !regenerateState.ok ? (
            <p role="alert" className="text-xs text-danger">
              {regenerateState.error.message}
            </p>
          ) : null}
          <div>
            <Button type="submit" variant="secondary" size="sm" disabled={regeneratePending}>
              {regeneratePending ? "Verifying…" : "Generate new codes"}
            </Button>
          </div>
        </form>
      ) : null}

      {newCodes ? (
        <div className="space-y-2 border-t border-edge-soft px-4 py-4 sm:px-5">
          <p className="text-xs font-medium text-foreground">
            New recovery codes — shown ONLY this one time. Previous codes no longer work.
          </p>
          <div className="grid grid-cols-2 gap-2 rounded-md border border-edge-soft bg-background p-3 font-mono text-xs text-foreground">
            {newCodes.map((code) => (
              <span key={code}>{code}</span>
            ))}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => copyCodes(newCodes)}>
              {copied ? "Copied" : "Copy all"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => downloadCodes(newCodes)}>
              Download .txt
            </Button>
          </div>
        </div>
      ) : null}


      {panel === "disable" && factorId !== null ? (
        <form action={disableFormAction} className="space-y-2 border-t border-edge-soft px-4 py-4 sm:px-5">
          <input type="hidden" name="factorId" value={factorId} />
          <p className="text-xs text-muted">
            Disabling removes your authenticator and all recovery codes, and
            signs out your other sessions. Confirm with a current 6-digit code.
          </p>
          <input
            name="code"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            required
            autoComplete="one-time-code"
            className="w-40 rounded-md border border-edge-strong bg-background px-3 py-2 text-center text-lg tracking-[0.3em] text-foreground placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
            placeholder="000000"
          />
          {disableState && !disableState.ok ? (
            <p role="alert" className="text-xs text-danger">
              {disableState.error.message}
            </p>
          ) : null}
          <div>
            <Button type="submit" variant="secondary" size="sm" disabled={disablePending}>
              {disablePending ? "Verifying…" : "Disable two-factor authentication"}
            </Button>
          </div>
        </form>
      ) : null}

      {disableState?.ok ? (
        <div className="border-t border-edge-soft px-4 py-3 text-xs text-foreground sm:px-5" role="status">
          Two-factor authentication is now disabled on this account.
        </div>
      ) : null}

    </div>
  );
}
