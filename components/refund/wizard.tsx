"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refundCreateAction } from "@/app/actions/refund";
import type { PaymentMethod } from "@/lib/supabase/types";
import type { ProfileRow } from "@/lib/repositories/profile.repository";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea, ActionError } from "@/components/ui/input";
import { ConfirmDialog, ChangeBlock } from "@/components/ui/dialog";
import { formatTaka } from "@/utils/format";

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "CASH", label: "Cash" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "BANK", label: "Bank" },
  { value: "MOBILE_BANKING", label: "Mobile Banking" },
];

export type RefundAllocationTarget = {
  allocationId: string;
  label: string;
  amount: number;
};

export type RefundPaymentData = {
  paymentId: string;
  bmrId: string;
  receiptNumber: string;
  bmrNumber: number;
  customerName: string;
  paymentDate: string;
  targets: RefundAllocationTarget[];
  defaultApprover?: string;
};

export function RefundWizard({
  payment,
  admins,
}: {
  payment: RefundPaymentData;
  admins: ProfileRow[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [refundDate, setRefundDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");
  const [approvedBy, setApprovedBy] = useState(payment.defaultApprover ?? "");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedTargets = payment.targets.filter((t) => selected[t.allocationId]);
  const total = selectedTargets.reduce((s, t) => s + t.amount, 0);
  const valid =
    selectedTargets.length > 0 &&
    total > 0 &&
    !!refundDate &&
    reason.trim().length > 0 &&
    !!approvedBy;

  function toggle(id: string) {
    setSelected((sel) => ({ ...sel, [id]: !sel[id] }));
  }

  async function submit() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const result: ActionResult<{ refundId: string }> = await refundCreateAction({
      bmrId: payment.bmrId,
      paymentId: payment.paymentId,
      amount: String(total),
      refundDate,
      method,
      reason: reason.trim(),
      approvedBy,
      targetAllocationIds: selectedTargets.map((t) => t.allocationId),
      chequeNumber: fields.chequeNumber || null,
      chequeDate: fields.chequeDate || null,
      bankName: fields.bankName || null,
      mobileBankingProvider: fields.mobileBankingProvider || null,
      transactionReference: fields.transactionReference || null,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/financial/refunds/${result.data.refundId}`);
  }

  return (
    <div className="rounded-lg border border-edge bg-surface p-5">
      <div className="mb-4 rounded-md border border-edge bg-surface-muted px-4 py-3 text-sm">
        <p className="font-semibold text-foreground">
          {payment.receiptNumber} · BMR {payment.bmrNumber} · {payment.customerName}
        </p>
        <p className="text-muted">Payment date {payment.paymentDate}</p>
      </div>

      <div className="space-y-4">
        <div>
          <p className="mb-2 text-[13px] font-medium text-foreground">Allocations to refund *</p>
          <div className="divide-y divide-edge overflow-hidden rounded-md border border-edge">
            {payment.targets.map((t) => {
              const on = !!selected[t.allocationId];
              return (
                <label key={t.allocationId} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-surface-muted">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggle(t.allocationId)}
                    className="h-4 w-4 accent-accent"
                  />
                  <span className="min-w-0 flex-1 text-sm text-foreground">{t.label}</span>
                  <span className="text-sm font-medium tabular-nums text-foreground">{formatTaka(t.amount)}</span>
                </label>
              );
            })}
            {payment.targets.length === 0 ? (
              <p className="px-3 py-4 text-sm text-muted">
                This payment has no active allocations to refund.
              </p>
            ) : null}
          </div>
          <p className="mt-2 text-sm text-muted">
            Refund total: <strong className="tabular-nums text-danger">{formatTaka(total)}</strong>
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Refund date *">
            <Input type="date" value={refundDate} onChange={(e) => setRefundDate(e.target.value)} />
          </Field>
          <Field label="Method *">
            <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {method === "CHEQUE" ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Cheque number">
              <Input value={fields.chequeNumber ?? ""} onChange={(e) => setFields((f) => ({ ...f, chequeNumber: e.target.value }))} maxLength={50} />
            </Field>
            <Field label="Bank name">
              <Input value={fields.bankName ?? ""} onChange={(e) => setFields((f) => ({ ...f, bankName: e.target.value }))} maxLength={100} />
            </Field>
            <Field label="Cheque date">
              <Input type="date" value={fields.chequeDate ?? ""} onChange={(e) => setFields((f) => ({ ...f, chequeDate: e.target.value }))} />
            </Field>
          </div>
        ) : null}
        {method === "MOBILE_BANKING" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Provider">
              <Input value={fields.mobileBankingProvider ?? ""} onChange={(e) => setFields((f) => ({ ...f, mobileBankingProvider: e.target.value }))} maxLength={50} />
            </Field>
            <Field label="Transaction reference">
              <Input value={fields.transactionReference ?? ""} onChange={(e) => setFields((f) => ({ ...f, transactionReference: e.target.value }))} maxLength={100} />
            </Field>
          </div>
        ) : null}

        <Field label="Reason *" error={error}>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} placeholder="Why is this being refunded?" />
        </Field>

        <Field label="Approving admin *" hint="Refunds require approval from an active admin">
          <Select value={approvedBy} onChange={(e) => setApprovedBy(e.target.value)}>
            <option value="">Select…</option>
            {admins.map((a) => (
              <option key={a.id} value={a.id}>
                {a.full_name}
              </option>
            ))}
          </Select>
        </Field>

        <ActionError error={error} />
      </div>

      <div className="flex justify-end pt-4">
        <Button type="button" onClick={() => setConfirm(true)} disabled={!valid}>
          Review refund
        </Button>
      </div>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={submit}
        title="Issue this refund?"
        confirmLabel="Issue refund"
        danger
        busy={busy}
      >
        <p>
          <strong>{formatTaka(total)}</strong> will be refunded from{" "}
          <strong>{payment.receiptNumber}</strong> via{" "}
          <strong>{METHODS.find((m) => m.value === method)?.label}</strong>. The selected allocations
          are reversed and the BMR&apos;s outstanding balance increases.
        </p>
        <ul className="mt-2 space-y-1 rounded-md border border-edge p-2 text-sm">
          {selectedTargets.map((t) => (
            <li key={t.allocationId} className="flex justify-between text-foreground">
              <span>{t.label}</span>
              <span className="tabular-nums">{formatTaka(t.amount)}</span>
            </li>
          ))}
        </ul>
        <ChangeBlock label={payment.receiptNumber} current="ACTIVE allocations" next="REFUNDED allocations" />
        <p className="text-xs text-muted">This cannot be undone. Refunds can later be cancelled.</p>
      </ConfirmDialog>
    </div>
  );
}