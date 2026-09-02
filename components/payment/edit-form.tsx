"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { paymentEditAction } from "@/app/actions/payment";
import type { Target } from "@/app/(app)/financial/payments/types";
import type { PaymentMethod } from "@/lib/supabase/types";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, ActionError } from "@/components/ui/input";
import { formatTaka } from "@/utils/format";

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "CASH", label: "Cash" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "BANK", label: "Bank" },
  { value: "MOBILE_BANKING", label: "Mobile Banking" },
];

export function EditPaymentForm({
  payment,
  targets,
  preselected,
}: {
  payment: {
    id: string;
    bmrNumber: number;
    customerName: string;
    projectName: string;
    amount: number;
    paymentDate: string;
    method: PaymentMethod;
    receiptNumber: string;
    chequeNumber: string;
    chequeDate: string;
    bankName: string;
    mobileBankingProvider: string;
    transactionReference: string;
    notes: string;
  };
  targets: Target[];
  preselected: Record<string, number>;
}) {
  const router = useRouter();
  const [amount, setAmount] = useState(String(payment.amount));
  const [paymentDate, setPaymentDate] = useState(payment.paymentDate);
  const [method, setMethod] = useState<PaymentMethod>(payment.method);
  const [fields, setFields] = useState({
    receiptNumber: payment.receiptNumber,
    chequeNumber: payment.chequeNumber,
    chequeDate: payment.chequeDate,
    bankName: payment.bankName,
    mobileBankingProvider: payment.mobileBankingProvider,
    transactionReference: payment.transactionReference,
    notes: payment.notes,
  });
  const [selection, setSelection] = useState<Record<string, number>>({ ...preselected });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amountNum = Number(amount) || 0;
  const allocated = Object.values(selection).reduce((s, v) => s + (Number(v) || 0), 0);
  const remaining = amountNum - allocated;
  const overAllocated = targets.some(
    (t) => selection[t.key] !== undefined && (selection[t.key] ?? 0) > t.available + 0.005
  );
  const valid =
    amountNum > 0 && !!paymentDate && Object.keys(selection).length > 0 && Math.abs(remaining) < 0.005 && !overAllocated;

  function toggleTarget(key: string, available: number) {
    setSelection((sel) => {
      const next = { ...sel };
      if (next[key] !== undefined) delete next[key];
      else {
        // Never let the selection exceed the payment amount: cap the assigned
        // amount at the unallocated remainder (Allocated <= Payment always).
        const allocated = Object.values(sel).reduce((s, v) => s + (Number(v) || 0), 0);
        const room = Math.round((amountNum - allocated) * 100) / 100;
        if (room <= 0.005) return sel;
        next[key] = Math.round(Math.min(available, room) * 100) / 100;
      }
      return next;
    });
  }

  async function submit() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const plan = targets
      .filter((t) => selection[t.key] !== undefined)
      .map((t) => ({ type: t.type, targetId: t.targetId, amount: String(selection[t.key]), bmrPropertyId: t.bmrPropertyId }));
    const result: ActionResult<{ paymentId: string }> = await paymentEditAction({
      paymentId: payment.id,
      amount: String(amountNum),
      paymentDate,
      method,
      plan,
      receiptNumber: fields.receiptNumber || null,
      chequeNumber: fields.chequeNumber || null,
      chequeDate: fields.chequeDate || null,
      bankName: fields.bankName || null,
      mobileBankingProvider: fields.mobileBankingProvider || null,
      transactionReference: fields.transactionReference || null,
      notes: fields.notes || null,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/financial/payments/${payment.id}`);
  }

  return (
    <div className="space-y-5">
      <div className="rounded-md border border-edge bg-surface-muted px-4 py-3 text-sm">
        <p className="font-semibold text-foreground">
          BMR {payment.bmrNumber} · {payment.customerName}
        </p>
        <p className="text-muted">{payment.projectName}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Receipt number">
          <Input value={fields.receiptNumber} onChange={(e) => setFields((f) => ({ ...f, receiptNumber: e.target.value }))} maxLength={100} />
        </Field>
        <Field label="Amount (৳) *">
          <Input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Payment date *">
          <Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Method *">
          <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Notes">
          <Input value={fields.notes} onChange={(e) => setFields((f) => ({ ...f, notes: e.target.value }))} maxLength={1000} />
        </Field>
      </div>

      {method === "CHEQUE" ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Cheque number">
            <Input value={fields.chequeNumber} onChange={(e) => setFields((f) => ({ ...f, chequeNumber: e.target.value }))} maxLength={50} />
          </Field>
          <Field label="Bank name">
            <Input value={fields.bankName} onChange={(e) => setFields((f) => ({ ...f, bankName: e.target.value }))} maxLength={100} />
          </Field>
          <Field label="Cheque date">
            <Input type="date" value={fields.chequeDate} onChange={(e) => setFields((f) => ({ ...f, chequeDate: e.target.value }))} />
          </Field>
        </div>
      ) : null}
      {method === "MOBILE_BANKING" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Provider">
            <Input value={fields.mobileBankingProvider} onChange={(e) => setFields((f) => ({ ...f, mobileBankingProvider: e.target.value }))} maxLength={50} />
          </Field>
          <Field label="Transaction reference">
            <Input value={fields.transactionReference} onChange={(e) => setFields((f) => ({ ...f, transactionReference: e.target.value }))} maxLength={100} />
          </Field>
        </div>
      ) : null}

      <div>
        <div className="mb-2 grid grid-cols-3 gap-2 rounded-md border border-edge bg-surface-muted p-3 text-sm">
          <div>
            <p className="text-xs text-muted">Payment</p>
            <p className="font-semibold tabular-nums text-foreground">{formatTaka(amountNum)}</p>
          </div>
          <div>
            <p className="text-xs text-muted">Allocated</p>
            <p className="font-semibold tabular-nums text-success">{formatTaka(allocated)}</p>
          </div>
          <div>
            <p className="text-xs text-muted">Remaining</p>
            <p className={"font-semibold tabular-nums " + (remaining > 0 ? "text-warning" : "text-foreground")}>
              {formatTaka(remaining)}
            </p>
          </div>
        </div>

        <div className="max-h-[60vh] divide-y divide-edge overflow-y-auto rounded-md border border-edge">
          {targets.map((t) => {
            const selected = selection[t.key] !== undefined;
            const value = selection[t.key] ?? 0;
            return (
              <div key={t.key} className="flex w-full items-center gap-3 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => toggleTarget(t.key, t.available)}
                  className="h-4 w-4 shrink-0 accent-accent"
                />
                <div className="min-w-0 flex-1 whitespace-normal break-words">
                  <p className="text-sm font-medium text-foreground">{t.label}</p>
                  <p className="text-xs text-muted">
                    {t.type === "INSTALLMENT" ? "Installment" : t.type === "BOOKING" ? "Booking money" : "Dev charge"} ·
                    available {formatTaka(t.available)}
                  </p>
                </div>
                {selected ? (
                  <div className="w-32 shrink-0">
                    <Input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={value || ""}
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        setSelection((sel) => {
                          const next = { ...sel };
                          if (!e.target.value || Number.isNaN(num) || num <= 0) delete next[t.key];
                          else next[t.key] = num;
                          return next;
                        });
                      }}
                      className="h-8"
                      aria-label={`Amount for ${t.label}`}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
          {targets.length === 0 ? (
            <p className="px-3 py-4 text-sm text-muted">No allocatable targets available for this BMR.</p>
          ) : null}
        </div>
      </div>

      <ActionError error={error} />
      <div className="flex justify-end gap-2 border-t border-edge pt-4">
        <Button type="button" variant="secondary" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="button" onClick={submit} disabled={busy || !valid}>
          {busy ? "Saving…" : "Save Changes"}
        </Button>
      </div>
    </div>
  );
}