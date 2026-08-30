"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { PaymentRow } from "@/lib/repositories/payment.repository";
import { paymentCancelAction, paymentBounceAction } from "@/app/actions/payment";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, ChangeBlock } from "@/components/ui/dialog";
import { ActionError, Field, Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/server/errors";
import { formatTaka } from "@/utils/format";
import { GeneratePaymentReceiptButton } from "@/components/pdf/generate-pdf-button";

export function PaymentActions({
  payment,
  isAdmin,
}: {
  payment: PaymentRow;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<null | "cancel" | "bounce">(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canMutate = isAdmin && payment.status === "ACTIVE";
  const isCheque = payment.method === "CHEQUE";

  async function submit() {
    if (!mode || !reason.trim()) {
      setError("A reason is required.");
      return;
    }
    setBusy(true);
    setError(null);
    const action = mode === "cancel" ? paymentCancelAction : paymentBounceAction;
    const result: ActionResult<{ paymentId: string }> = await action({
      paymentId: payment.id,
      reason: reason.trim(),
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    setMode(null);
    setBusy(false);
    router.refresh();
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <GeneratePaymentReceiptButton paymentId={payment.id} />
        {canMutate ? (
          <>
            <Link href={`/financial/payments/${payment.id}/edit`}>
              <Button size="sm" variant="secondary">
                Edit
              </Button>
            </Link>
            <Button size="sm" variant="secondary" onClick={() => setMode("bounce")} disabled={!isCheque}>
              Bounce cheque
            </Button>
            <Link href={`/financial/refunds/new?payment=${payment.id}`}>
              <Button size="sm" variant="secondary">
                Refund
              </Button>
            </Link>
            <Button size="sm" variant="danger" onClick={() => setMode("cancel")}>
              Cancel payment
            </Button>
          </>
        ) : (
          <span className="text-xs text-subtle">
            {payment.status === "ACTIVE" ? "Staff: read-only" : "This payment is final"}
          </span>
        )}
      </div>

      <ConfirmDialog
        open={mode !== null}
        onClose={() => {
          setMode(null);
          setError(null);
        }}
        onConfirm={submit}
        title={mode === "bounce" ? "Bounce this cheque?" : "Cancel this payment?"}
        confirmLabel={mode === "bounce" ? "Mark as bounced" : "Cancel payment"}
        danger
        busy={busy}
        confirmDisabled={!reason.trim()}
      >
        {mode === "bounce" ? (
          <div className="space-y-3">
            <p>
              This cheque payment of <strong>{formatTaka(payment.amount)}</strong> will be marked{" "}
              <strong>BOUNCED</strong>. Every allocation will be reversed and the affected
              installments / charges / booking money will return to unpaid.
            </p>
            <ChangeBlock
              label={payment.receipt_number ?? "Payment"}
              current="ACTIVE"
              next="BOUNCED"
            />
            <p className="text-xs text-muted">
              The original record is kept for history. This cannot be undone.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <p>
              This payment of <strong>{formatTaka(payment.amount)}</strong> will be marked{" "}
              <strong>CANCELLED</strong>. Its allocations are reversed and the money is returned to
              the BMR&apos;s outstanding balance.
            </p>
            <ChangeBlock label={payment.receipt_number ?? "Payment"} current="ACTIVE" next="CANCELLED" />
            <p className="text-xs text-muted">
              The record remains visible. This cannot be undone.
            </p>
          </div>
        )}
        <Field label="Reason" error={error}>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Required reason…"
            maxLength={1000}
          />
        </Field>
        <ActionError error={error} />
      </ConfirmDialog>
    </>
  );
}