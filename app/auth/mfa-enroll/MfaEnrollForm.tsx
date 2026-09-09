"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { beginTotpEnrollmentAction, completeTotpEnrollmentAction } from "@/app/actions/mfa";
import type { TotpEnrollment } from "@/lib/server/mfa";
import type { ActionResult } from "@/lib/server/errors";

const initialState: ActionResult<{ recoveryCodes: string[]; next: string }> | null = null;

/**
 * Enrollment flow:
 *   1. "Begin setup" creates a TOTP factor via GoTrue (secret lives ONLY in
 *      GoTrue; this app never persists it).
 *   2. Scan the QR (or enter the manual key), then submit the FIRST code —
 *      MFA is not active until GoTrue accepts it.
 *   3. On success the one-time recovery codes are displayed exactly once.
 */
export default function MfaEnrollForm({ next, mandatory }: { next: string; mandatory: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<TotpEnrollment | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [beginning, startBegin] = useTransition();
  const [verifyState, verifyAction, verifyPending] = useActionState(
    completeTotpEnrollmentAction,
    initialState
  );
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<"secret" | "codes" | null>(null);

  // NOTE: deliberately NO router.refresh() here. Completing enrollment already
  // upgraded the session to aal2, but a full-page refresh would re-render this
  // page server-side, where the now-set mfa_enrolled_at marker would make the
  // page immediately continue or challenge — stealing the one-time recovery
  // codes screen before the user can save them. Keeping the client state means
  // the codes stay visible until the user clicks "Continue" (which pushes to
  // the target route; the proxy lets the aal2 session through).

  function begin() {
    setSetupError(null);
    startBegin(async () => {
      const result = await beginTotpEnrollmentAction();
      if (result.ok) {
        setSetup(result.data);
      } else {
        setSetupError(result.error.message);
      }
    });
  }

  async function copy(value: string, what: "secret" | "codes") {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard unavailable (permissions/insecure context); the manual key
      // remains selectable on screen.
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

  if (verifyState?.ok) {
    const codes = verifyState.data.recoveryCodes;
    return (
      <div className="space-y-4 rounded-md border border-edge bg-surface p-4">
        <h2 className="text-sm font-semibold text-foreground">Save your recovery codes</h2>
        <p className="text-xs text-muted">
          Each code works exactly once if you lose access to your authenticator.
          They are shown ONLY this one time — store them somewhere safe now.
        </p>
        <div className="grid grid-cols-2 gap-2 rounded-md border border-edge-soft bg-background p-3 font-mono text-xs text-foreground">
          {codes.map((code) => (
            <span key={code}>{code}</span>
          ))}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => copy(codes.join("\n"), "codes")}
            className="rounded-md border border-edge px-3 py-1.5 text-xs font-medium text-muted hover:text-foreground"
          >
            {copied === "codes" ? "Copied" : "Copy all"}
          </button>
          <button
            type="button"
            onClick={() => downloadCodes(codes)}
            className="rounded-md border border-edge px-3 py-1.5 text-xs font-medium text-muted hover:text-foreground"
          >
            Download .txt
          </button>
        </div>
        <label className="flex items-start gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={saved}
            onChange={(event) => setSaved(event.target.checked)}
            className="mt-0.5"
          />
          I have saved my recovery codes in a safe place.
        </label>
        <button
          type="button"
          disabled={!saved}
          onClick={() => router.push(verifyState.data.next)}
          className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          Continue
        </button>
      </div>
    );
  }


  if (!setup) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted">
          You will scan a QR code with your authenticator app, then confirm the
          first 6-digit code it shows. After that, every sign-in asks for a
          fresh code.
        </p>
        {setupError ? (
          <p role="alert" className="text-sm text-danger">
            {setupError}
          </p>
        ) : null}
        <button
          type="button"
          onClick={begin}
          disabled={beginning}
          className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {beginning ? "Preparing…" : "Begin setup"}
        </button>
        {!mandatory ? (
          <Link
            href="/account?section=security"
            className="block text-center text-xs font-medium text-muted hover:text-foreground hover:underline"
          >
            Cancel — I&apos;ll do this later
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-md border border-edge bg-surface p-4">
        <div className="rounded-md bg-white p-3">
          {/* GoTrue returns an SVG data-URI QR code; render it directly. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qrCode} alt="Authenticator QR code" className="mx-auto h-44 w-44" />
        </div>
        <div>
          <p className="text-xs font-medium text-muted">Can&apos;t scan? Enter this key manually:</p>
          <div className="mt-1 flex items-center gap-2">
            <code className="flex-1 break-all rounded-md border border-edge-soft bg-background px-2 py-1.5 font-mono text-xs text-foreground">
              {setup.secret}
            </code>
            <button
              type="button"
              onClick={() => copy(setup.secret, "secret")}
              className="rounded-md border border-edge px-2 py-1.5 text-xs font-medium text-muted hover:text-foreground"
            >
              {copied === "secret" ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      </div>

      <form action={verifyAction} className="space-y-3">
        <input type="hidden" name="factorId" value={setup.factorId} />
        <input type="hidden" name="next" value={next} />
        <div className="space-y-1">
          <label htmlFor="enroll-code" className="block text-sm font-medium text-muted">
            Enter the 6-digit code to confirm
          </label>
          <input
            id="enroll-code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            required
            className="w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-center text-lg tracking-[0.4em] text-foreground placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
            placeholder="000000"
          />
          <p className="text-xs text-muted">
            Two-factor authentication activates only after this first code is verified.
          </p>
        </div>
        {verifyState && !verifyState.ok ? (
          <p role="alert" className="text-sm text-danger">
            {verifyState.error.message}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={verifyPending}
          className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {verifyPending ? "Verifying…" : "Verify and enable MFA"}
        </button>
      </form>
    </div>
  );

}
