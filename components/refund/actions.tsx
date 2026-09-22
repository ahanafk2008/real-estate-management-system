"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refundCancelAction } from "@/app/actions/refund";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, ChangeBlock } from "@/components/ui/dialog";
import { Field, Textarea, ActionError } from "@/components/ui/input";
import type { ActionResult } from "@/lib/server/errors";
import { formatTaka } from "@/utils/format";
import { GenerateRefundReceiptButton } from "@/components/pdf/generate-pdf-button";

export function RefundActions({
  refundId,
  status,
  isAdmin,
  amount,
}: {
  refundId: string;
  status: string;
  isAdmin: boolean;
  amount: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isAdmin || status !== "ACTIVE") {
    return status === "ACTIVE" ? (
      // Batch 4W: refund cancellation is a class-B destructive operation and
      // stays with ADMIN; copy no longer describes STAFF as read-only.
      <span className="text-xs text-subtle">Refund cancellation is available to administrators</span>
    ) : null;
  }

  async function submit() {
    if (!reason.trim()) {
      setError("A reason is required.");
      return;
    }
    setBusy(true);
    setError(null);
    const result: ActionResult<{ refundId: string }> = await refundCancelAction({
      refundId,
      reason: reason.trim(),
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    setOpen(false);
    setBusy(false);
    router.refresh();
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <GenerateRefundReceiptButton refundId={refundId} />
        <Button size="sm" variant="danger" onClick={() => setOpen(true)}>
          Cancel refund
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
        }}
        onConfirm={submit}
        title="Cancel this refund?"
        confirmLabel="Cancel refund"
        danger
        busy={busy}
        confirmDisabled={!reason.trim()}
      >
        <p>
          Refund of <strong>{formatTaka(amount)}</strong> will be marked <strong>CANCELLED</strong>.
          The money is returned to the payment&apos;s allocations and the BMR&apos;s outstanding
          balance is reduced.
        </p>
        <ChangeBlock label="Refund" current="ACTIVE" next="CANCELLED" />
        <Field label="Reason" error={error}>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Required reason…" maxLength={1000} />
        </Field>
        <ActionError error={error} />
      </ConfirmDialog>
    </>
  );
}