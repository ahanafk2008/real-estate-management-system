"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { earlySettlementAction } from "@/app/actions/settlement";
import type { PaymentMethod } from "@/lib/supabase/types";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea, ActionError } from "@/components/ui/input";
import { ConfirmDialog, ChangeBlock } from "@/components/ui/dialog";
import { formatTaka } from "@/utils/format";

export function SettlementForm({
  initial,
}: {
  initial: {
    bmrId: string;
    bmrNumber: number;
    customerName: string;
    projectName: string;
    remaining: number;
    breakdown: { booking: number; installments: number; devCharges: number };
  };
}) {
  const router = useRouter();
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [notes, setNotes] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const valid = !!paymentDate;

  async function submit() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const result: ActionResult<{ paymentId: string }> = await earlySettlementAction({
      bmrId: initial.bmrId,
      amount: String(initial.remaining),
      paymentDate,
      method,
      notes: notes || null,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/financial/payments/${result.data.paymentId}`);
  }

  return (
    <div className="rounded-lg border border-edge bg-surface p-5">
      <div className="mb-4 rounded-md border border-edge bg-surface-muted px-4 py-3 text-sm">
        <p className="font-semibold text-foreground">
          BMR {initial.bmrNumber} · {initial.customerName}
        </p>
        <p className="text-muted">{initial.projectName}</p>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 rounded-md border border-edge p-3 text-sm">
        <div>
          <p className="text-xs text-muted">Booking money</p>
          <p className="font-medium tabular-nums text-foreground">{formatTaka(initial.breakdown.booking)}</p>
        </div>
        <div>
          <p className="text-xs text-muted">Installments</p>
          <p className="font-medium tabular-nums text-foreground">{formatTaka(initial.breakdown.installments)}</p>
        </div>
        <div>
          <p className="text-xs text-muted">Dev charges</p>
          <p className="font-medium tabular-nums text-foreground">{formatTaka(initial.breakdown.devCharges)}</p>
        </div>
        <div>
          <p className="text-xs text-muted">Total due</p>
          <p className="font-semibold tabular-nums text-foreground">{formatTaka(initial.remaining)}</p>
        </div>
      </div>

      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Payment date *">
            <Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
          </Field>
          <Field label="Method *" hint="Settlement is Cash or Bank only">
            <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              <option value="CASH">Cash</option>
              <option value="BANK">Bank</option>
            </Select>
          </Field>
        </div>
        <Field label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
        </Field>
        <ActionError error={error} />
      </div>

      <div className="flex justify-end pt-4">
        <Button type="button" onClick={() => setConfirm(true)} disabled={!valid}>
          Review settlement
        </Button>
      </div>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={submit}
        title="Settle this BMR?"
        confirmLabel="Confirm settlement"
        busy={busy}
      >
        <p>
          A single payment of <strong>{formatTaka(initial.remaining)}</strong> will cover every
          remaining obligation. The linked plots are marked <strong>COMPLETED</strong>.
        </p>
        <ChangeBlock label={`BMR ${initial.bmrNumber}`} current="ACTIVE" next="COMPLETED" />
        <p className="text-xs text-muted">
          This creates a payment record and cannot be undone.
        </p>
      </ConfirmDialog>
    </div>
  );
}