"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createInvitationAction, revokeInvitationAction } from "@/app/actions/company";
import type { InvitationRow } from "@/lib/repositories/invitation.repository";
import { Button } from "@/components/ui/button";
import { ActionError } from "@/components/ui/input";

/**
 * ADMIN-only "Add Staff" card (Batch 4Z Phase 2).
 *
 * Renders inside the Account/Settings workspace for active ADMINs only.
 * The browser supplies NOTHING the backend authorizes on: no company_id, no
 * role, no ownership — the server action → service → repository chain calls
 * the Phase 1 Postgres RPCs, which derive everything from the ADMIN's own
 * session. The plaintext token is displayed ONCE for sharing and then only
 * its hashed form exists anywhere.
 */

function formatExpiry(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

export function InviteStaffCard({
  invitations,
  appOrigin,
}: {
  invitations: InvitationRow[];
  appOrigin: string;
}) {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [revokingId, setRevokingId] = useState<string | null>(null);
  // Synchronous single-flight latch (same pattern as PromoteStaffCard): state
  // updates only commit after React flushes, so two same-tick clicks would
  // both reach the Server Action otherwise.
  const inFlight = useRef(false);

  const invitationUrl = token ? `${appOrigin}/invite?token=${token}` : null;

  function handleCreate() {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setToken(null);
    setCopied(false);
    startTransition(async () => {
      try {
        const result = await createInvitationAction();
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setToken(result.data.token);
        router.refresh();
      } catch {
        setError("Could not create the invitation. Please try again.");
      } finally {
        inFlight.current = false;
      }
    });
  }

  function handleRevoke(id: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setRevokingId(id);
    startTransition(async () => {
      try {
        const result = await revokeInvitationAction(id);
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        router.refresh();
      } catch {
        setError("Could not revoke the invitation. Please try again.");
      } finally {
        inFlight.current = false;
        setRevokingId(null);
      }
    });
  }

  async function handleCopy() {
    if (!invitationUrl) return;
    try {
      await navigator.clipboard.writeText(invitationUrl);
      setCopied(true);
    } catch {
      // Clipboard can be unavailable (permissions/HTTP); the URL stays visible
      // so the ADMIN can copy it manually.
      setCopied(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-4 rounded-md border border-edge bg-surface p-4">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Add staff</h3>
          <p className="mt-0.5 text-xs text-muted">
            Generate a single-use invitation link. Whoever opens it creates their own
            account (email or Google) and joins your workspace as a staff member. The
            link expires and can be revoked anytime.
          </p>
        </div>
        {error ? <ActionError error={error} /> : null}
        {token && invitationUrl ? (
          <div className="space-y-2">
            <label htmlFor="invitation-url" className="block text-xs font-medium text-muted">
              Invitation link (shown once)
            </label>
            <textarea
              id="invitation-url"
              readOnly
              rows={3}
              value={invitationUrl}
              className="w-full resize-none rounded-md border border-edge-strong bg-surface-muted px-3 py-2 font-mono text-[12px] text-foreground focus:outline-none focus:ring-2 focus:ring-focus"
            />
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={handleCopy}>
                {copied ? "Copied" : "Copy link"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setToken(null);
                  setCopied(false);
                }}
              >
                Done
              </Button>
            </div>
            {!copied ? (
              <p className="text-xs text-muted">
                Copy this link now — the invitation token is never displayed again after
                you leave this page.
              </p>
            ) : null}
          </div>
        ) : (
          <Button type="button" variant="primary" size="sm" onClick={handleCreate} disabled={pending} aria-busy={pending}>
            {pending ? "Generating…" : "Generate invitation link"}
          </Button>
        )}
      </div>

      <div className="rounded-md border border-edge bg-surface">
        <div className="border-b border-edge px-4 py-3">
          <h3 className="text-sm font-semibold text-foreground">Active invitations</h3>
          <p className="mt-0.5 text-xs text-muted">Pending links for your workspace.</p>
        </div>
        {invitations.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted">No active invitations.</p>
        ) : (
          <ul className="divide-y divide-edge">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 text-sm">
                  <p className="text-foreground">Staff invitation</p>
                  <p className="text-xs text-muted">Expires {formatExpiry(invitation.expires_at)}</p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={pending && revokingId === invitation.id}
                  aria-busy={pending && revokingId === invitation.id}
                  onClick={() => handleRevoke(invitation.id)}
                >
                  {pending && revokingId === invitation.id ? "Revoking…" : "Revoke"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

