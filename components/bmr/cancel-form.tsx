"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { bmrCancelAction } from "@/app/actions/bmr";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { Field, Textarea, ActionError } from "@/components/ui/input";
import { ConfirmDialog, ChangeBlock } from "@/components/ui/dialog";
import { formatTaka } from "@/utils/format";

export function CancelBmrForm({
  bmrId,
  bmrNumber,
  payable,
  paid,
}: {
  bmrId: string;
  bmrNumber: number;
  payable: number;
  paid: number;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The form receives the two authoritative ledger figures (v_bmr_ledger
  // total_payable / total_paid) and derives the outstanding balance locally
  // using the view's own definition: remaining = total_payable − total_paid.
  // The database stays authoritative — the server re-checks the balance when
  // the cancellation is executed.
  const remaining = payable - paid;
  const invalid = remaining > 0;
  const valid = reason.trim().length > 0;

  async function submit() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const result: ActionResult<{ bmrId: string }> = await bmrCancelAction({
      bmrId,
      reason: reason.trim(),
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/bmrs/${bmrId}`);
  }

  return (
    <div className="space-y-4">
      {invalid ? (
        <div className="rounded-md border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
          This BMR still has <strong>{formatTaka(remaining)}</strong> outstanding. Refund the paid
          money ({formatTaka(paid)}) before cancelling — the server will reject a cancellation with
          an unpaid balance.
        </div>
      ) : (
        <div className="rounded-md border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
          This BMR has <strong>{formatTaka(paid)}</strong> in paid allocations. On cancellation the
          balance reconstructs to zero and refunds must be issued separately if money was paid.
        </div>
      )}

      <Field label="Cancellation reason *" error={error}>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} placeholder="Why is this BMR being cancelled?" />
      </Field>

      <ActionError error={error} />

      <div className="flex justify-end border-t border-edge pt-4">
        <Button type="button" variant="danger" className="min-h-11 sm:min-h-0" onClick={() => setConfirm(true)} disabled={!valid}>
          Cancel BMR
        </Button>
      </div>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={submit}
        title="Cancel this BMR?"
        confirmLabel="Cancel BMR"
        danger
        busy={busy}
      >
        <p>
          BMR <strong>{bmrNumber}</strong> will be marked <strong>CANCELLED</strong>. Linked plots are
          returned to <strong>AVAILABLE</strong> and every outstanding obligation is voided.
        </p>
        <ChangeBlock label={`BMR ${bmrNumber}`} current="ACTIVE" next="CANCELLED" />
        <p className="text-xs text-muted">This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}