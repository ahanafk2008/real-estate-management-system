"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { promoteStaffToAdminAction } from "@/app/actions/promotion";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ActionError } from "@/components/ui/input";
import type { ProfileRow } from "@/lib/repositories/profile.repository";

/**
 * ADMIN-only promotion control (Batch 4Q).
 *
 * Renders on the existing /settings surface for authorized ADMINs only. Each
 * active STAFF user gets one fixed-direction action: "Promote to ADMIN".
 * There is no role dropdown, no arbitrary role editing, no demotion, no
 * cross-user data — the dialog asks for explicit confirmation and states
 * exactly what the transition does (and that it does NOT grant access to
 * another user's ERP: every account keeps its own private workspace).
 */
export function PromoteStaffCard({
  staff,
  currentUserId,
}: {
  staff: ProfileRow[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [target, setTarget] = useState<ProfileRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successName, setSuccessName] = useState<string | null>(null);
  // Synchronous single-flight latch: `busy` state only renders after React
  // commits, so two clicks dispatched in the same task would otherwise both
  // reach the Server Action. The ref is set/cleared before any await.
  const inFlight = useRef(false);

  // The promoting ADMIN can never target themselves from this UI (defense in
  // depth — the database RPC also rejects actor = target outright).
  const promotable = staff.filter((member) => member.id !== currentUserId);

  async function confirmPromote() {
    if (!target || inFlight.current) return; // prevents accidental duplicate submissions
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await promoteStaffToAdminAction(undefined, buildForm(target));
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setSuccessName(target.full_name || "User");
      setTarget(null);
      // Re-render the server component so the promoted user leaves the list.
      router.refresh();
    } catch {
      setError("Promotion failed due to an unexpected server error. Please try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (promotable.length === 0 && !successName && !error) {
    return (
      <Card>
        <CardHeader
          title="User promotion"
          description="Promote an active STAFF account to ADMIN."
        />
        <p className="px-4 py-3 text-sm text-muted">No active STAFF accounts to promote.</p>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader
        title="User promotion"
        description="Promote an active STAFF account to ADMIN. Promotion is audited and cannot be undone from this screen."
      />
      <div className="divide-y divide-edge">
        {successName ? (
          <p className="px-4 py-3 text-sm text-success" role="status">
            {successName} was promoted to ADMIN.
          </p>
        ) : null}
        {error && !target ? <ActionError error={error} /> : null}
        {promotable.map((member) => (
          <div
            key={member.id}
            className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">
                {member.full_name || "Unnamed user"}
              </p>
              <p className="text-xs text-muted">
                Current role: <span className="font-mono">STAFF</span>
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => {
                setError(null);
                setSuccessName(null);
                setTarget(member);
              }}
            >
              Promote to ADMIN
            </Button>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={target !== null}
        onClose={() => {
          if (busy) return;
          setTarget(null);
          setError(null);
        }}
        title={target ? `Promote ${target.full_name || "this user"} to ADMIN?` : "Promote to ADMIN?"}
        confirmLabel="Promote to ADMIN"
        busy={busy}
        onConfirm={confirmPromote}
      >
        <p>
          This changes{" "}
          <strong className="text-foreground">{target?.full_name || "this user"}</strong>
          &apos;s role from <span className="font-mono">STAFF</span> to{" "}
          <span className="font-mono">ADMIN</span>. The change is recorded in the audit log and
          cannot be undone from this screen.
        </p>
        <p>
          They will keep their own private workspace and gain ADMIN capabilities in it. This does
          NOT give them access to your data or anyone else&apos;s ERP.
        </p>
        {error ? <ActionError error={error} /> : null}
      </ConfirmDialog>
    </Card>
  );
}

function buildForm(target: ProfileRow): FormData {
  const formData = new FormData();
  formData.set("targetUserId", target.id);
  return formData;
}
