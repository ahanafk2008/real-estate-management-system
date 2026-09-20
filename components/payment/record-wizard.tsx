"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { paymentRecordAction } from "@/app/actions/payment";
import type { Target } from "@/app/(app)/financial/payments/types";
import type { PaymentMethod } from "@/lib/supabase/types";
import type { ActionResult } from "@/lib/server/errors";
import { Stepper } from "@/components/ui/stepper";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, ActionError } from "@/components/ui/input";
import { FinancialSummary } from "@/components/ui/money";
import { formatTaka } from "@/utils/format";

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "CASH", label: "Cash" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "BANK", label: "Bank" },
  { value: "MOBILE_BANKING", label: "Mobile Banking" },
];

type Selection = Record<string, number>;

export type RecordPaymentInitial = {
  bmrId: string;
  bmrNumber: number;
  customerName: string;
  projectName: string;
  ledger: { payable: number; paid: number; remaining: number };
  targets: Target[];
};

export function RecordPaymentWizard({
  initial,
  originatingInstallmentId,
}: {
  initial: RecordPaymentInitial;
  originatingInstallmentId?: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [methodFields, setMethodFields] = useState<Record<string, string>>({});
  const [receiptNumber, setReceiptNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [selection, setSelection] = useState<Selection>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const steps = ["Payment information", "Method details", "Allocation", "Review"];
  const paymentAmount = Number(amount) || 0;
  // Temporary allocation UI state only — after submission the database ledger
  // (payments + payment_allocations) remains authoritative.
  const allocatedPaymentAmount = Object.values(selection).reduce(
    (s, v) => s + (Number(v) || 0),
    0
  );
  const unallocatedPaymentAmount = paymentAmount - allocatedPaymentAmount;

  const methodNeedsDetails = method === "CHEQUE" || method === "MOBILE_BANKING";

  function round2(n: number) {
    return Math.round(n * 100) / 100;
  }

  // The BMR's outstanding allocatable balance: the sum of every allocation
  // target the server still accepts (booking money, installments, and
  // development charges with a remaining balance). The server-side
  // apply_allocation_plan caps every allocation at the target's remaining
  // balance and requires the plan total to equal the payment amount, so a
  // payment above this balance has no legal allocation plan and would be
  // rejected — overpayments are not a supported business rule. The wizard
  // therefore blocks the amount here, before the allocation step, instead of
  // letting the admin walk into an unallocatable payment.
  const totalAllocatable = round2(initial.targets.reduce((s, t) => s + t.available, 0));
  const amountExceedsBalance = paymentAmount > totalAllocatable + 0.005;
  const hasNoOutstandingBalance = initial.targets.length === 0;

  function toggleTarget(key: string, available: number) {
    setSelection((sel) => {
      const next = { ...sel };
      if (next[key] !== undefined) {
        delete next[key];
      } else {
        // The allocation state may only ever contain amounts the current
        // payment can cover: cap the assignment at the unallocated remainder
        // so Allocated <= Payment always holds.
        const allocated = Object.values(sel).reduce((s, v) => s + (Number(v) || 0), 0);
        const room = round2(paymentAmount - allocated);
        if (room <= 0.005) return sel;
        next[key] = round2(Math.min(available, room));
      }
      return next;
    });
  }

  // "Auto-distribute payment": distribute the current payment amount
  // sequentially across the installments (targets are ordered earliest
  // installment first), funding each installment's remaining balance with as
  // much of the payment as is left. This never allocates more than the
  // payment and never more than an installment's remaining balance.
  function autoDistributePayment() {
    setSelection(() => {
      const next: Selection = {};
      let remainingPayment = round2(paymentAmount);
      for (const t of initial.targets) {
        if (remainingPayment <= 0.005) break;
        if (t.type !== "INSTALLMENT" || t.available <= 0) continue;
        const allocation = round2(Math.min(remainingPayment, t.available));
        if (allocation > 0) {
          next[t.key] = allocation;
          remainingPayment = round2(remainingPayment - allocation);
        }
      }
      return next;
    });
  }

  function setTargetAmount(key: string, value: string) {
    setSelection((sel) => {
      const next = { ...sel };
      const num = Number(value);
      if (!value || Number.isNaN(num) || num <= 0) {
        delete next[key];
      } else {
        next[key] = num;
      }
      return next;
    });
  }

  const canNext = useMemo(() => {
    if (step === 0) return paymentAmount > 0 && !!paymentDate && !amountExceedsBalance;
    if (step === 1) {
      if (method === "CHEQUE") return !!(methodFields.chequeNumber && methodFields.bankName);
      if (method === "MOBILE_BANKING")
        return !!(methodFields.mobileBankingProvider && methodFields.transactionReference);
      return true;
    }
    if (step === 2) {
      const overAllocated = initial.targets.some(
        (t) => selection[t.key] !== undefined && (selection[t.key] ?? 0) > t.available + 0.005
      );
      return (
        paymentAmount > 0 &&
        Object.keys(selection).length > 0 &&
        Math.abs(unallocatedPaymentAmount) < 0.005 &&
        !overAllocated
      );
    }
    return true;
  }, [step, paymentAmount, paymentDate, method, methodFields, selection, unallocatedPaymentAmount, amountExceedsBalance, initial.targets]);

  async function submit() {
    setBusy(true);
    setError(null);
    const plan = initial.targets
      .filter((t) => selection[t.key] !== undefined)
      .map((t) => ({ type: t.type, targetId: t.targetId, amount: String(selection[t.key]), bmrPropertyId: t.bmrPropertyId }));
    const result: ActionResult<{ paymentId: string }> = await paymentRecordAction({
      bmrId: initial.bmrId,
      amount: String(paymentAmount),
      paymentDate,
      method,
      plan,
      receiptNumber: receiptNumber || null,
      notes: notes || null,
      chequeNumber: methodFields.chequeNumber || null,
      chequeDate: methodFields.chequeDate || null,
      bankName: methodFields.bankName || null,
      mobileBankingProvider: methodFields.mobileBankingProvider || null,
      transactionReference: methodFields.transactionReference || null,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      setStep(2);
      return;
    }
    router.push(`/financial/payments/${result.data.paymentId}`);
  }

  const selectedTargets = initial.targets.filter((t) => selection[t.key] !== undefined);

  return (
    <div className="rounded-lg border border-edge bg-surface p-5">
      <div className="mb-5 border-b border-edge pb-4">
        <p className="text-sm text-muted">
          BMR <span className="font-semibold text-foreground">{initial.bmrNumber}</span> ·{" "}
          {initial.customerName} · {initial.projectName}
        </p>
        <FinancialSummary
          payable={initial.ledger.payable}
          paid={initial.ledger.paid}
          remaining={initial.ledger.remaining}
          remainingLabel="Total Outstanding Balance"
          compact
        />
      </div>

      <Stepper steps={steps} current={step} />

      <div className="mt-6">
        {step === 0 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (৳) *">
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </Field>
            <Field label="Payment date *">
              <Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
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
            <Field label="Receipt number">
              <Input
                value={receiptNumber}
                onChange={(e) => setReceiptNumber(e.target.value)}
                maxLength={100}
              />
            </Field>
            <Field label="Notes">
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
            </Field>
            {paymentAmount > 0 && amountExceedsBalance ? (
              <div className="rounded-md border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger sm:col-span-2">
                {hasNoOutstandingBalance
                  ? "This BMR has no outstanding balance. A payment cannot be recorded because there are no unpaid obligations."
                  : `Payment exceeds the outstanding balance of ${formatTaka(totalAllocatable)}. A payment cannot be recorded for more than the BMR's unpaid obligations.`}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 1 ? (
          methodNeedsDetails ? (
            method === "CHEQUE" ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Cheque number *">
                  <Input
                    value={methodFields.chequeNumber ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, chequeNumber: e.target.value }))}
                    maxLength={50}
                  />
                </Field>
                <Field label="Bank name *">
                  <Input
                    value={methodFields.bankName ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, bankName: e.target.value }))}
                    maxLength={100}
                  />
                </Field>
                <Field label="Cheque date">
                  <Input
                    type="date"
                    value={methodFields.chequeDate ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, chequeDate: e.target.value }))}
                  />
                </Field>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Provider *">
                  <Input
                    value={methodFields.mobileBankingProvider ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, mobileBankingProvider: e.target.value }))}
                    maxLength={50}
                    placeholder="e.g. bKash, Nagad"
                  />
                </Field>
                <Field label="Transaction reference *">
                  <Input
                    value={methodFields.transactionReference ?? ""}
                    onChange={(e) => setMethodFields((f) => ({ ...f, transactionReference: e.target.value }))}
                    maxLength={100}
                  />
                </Field>
              </div>
            )
          ) : (
            <p className="text-sm text-muted">No additional details required for {METHODS.find((m) => m.value === method)?.label}.</p>
          )
        ) : null}

        {step === 2 ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-md border border-edge bg-surface-muted p-3 text-sm">
              <div>
                <p className="text-xs text-muted">Current Payment</p>
                <p className="font-semibold tabular-nums text-foreground">{formatTaka(paymentAmount)}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Allocated</p>
                <p className="font-semibold tabular-nums text-success">{formatTaka(allocatedPaymentAmount)}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Unallocated</p>
                <p
                  className={
                    "font-semibold tabular-nums " +
                    (unallocatedPaymentAmount < -0.005
                      ? "text-danger"
                      : unallocatedPaymentAmount > 0.005
                        ? "text-warning"
                        : "text-foreground")
                  }
                >
                  {formatTaka(unallocatedPaymentAmount)}
                </p>
              </div>
            </div>

            {unallocatedPaymentAmount < -0.005 ? (
              <p className="text-xs text-danger">
                Allocated exceeds the payment amount by {formatTaka(Math.abs(unallocatedPaymentAmount))}. Reduce one or
                more allocation amounts.
              </p>
            ) : null}

            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <p className="text-xs text-muted">
                Select where this payment goes. The full amount must be allocated before continuing.
                &quot;Auto-distribute payment&quot; automatically applies this payment to installments from the
                earliest unpaid installment onward — including partial amounts. All targets also accept manually
                entered partial amounts.
              </p>
              <Button
                type="button"
                variant="secondary"
                onClick={autoDistributePayment}
                disabled={paymentAmount <= 0 || !initial.targets.some((t) => t.type === "INSTALLMENT" && t.available > 0)}
                className="w-full shrink-0 sm:w-auto"
              >
                Auto-distribute payment
              </Button>
            </div>

            <div className="divide-y divide-edge overflow-hidden rounded-md border border-edge">
              {initial.targets.map((t) => {
                const selected = selection[t.key] !== undefined;
                const value = selection[t.key] ?? 0;
                const tooMuch = value > t.available;
                const isOriginatingInstallment =
                  originatingInstallmentId &&
                  t.type === "INSTALLMENT" &&
                  t.targetId === originatingInstallmentId;
                return (
                  <div
                    key={t.key}
                    className={
                      "flex items-start gap-3 px-3 py-2.5 " +
                      (isOriginatingInstallment
                        ? "bg-accent-wash/50 border-l-2 border-accent-strong"
                        : "")
                    }
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleTarget(t.key, t.available)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
                      aria-label={`Allocate to ${t.label}`}
                    />
                    <div className="min-h-0 min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <p className="whitespace-nowrap text-sm font-medium text-foreground">{t.label}</p>
                        <p className="whitespace-nowrap text-xs text-muted">Available {formatTaka(t.available)}</p>
                        {isOriginatingInstallment && (
                          <span className="whitespace-nowrap text-[10px] font-medium px-1.5 py-0.5 rounded bg-accent-wash text-accent-strong">
                            Originating installment
                          </span>
                        )}
                      </div>
                      {selected && !t.fixed ? (
                        <div className="mt-1.5 max-w-32">
                          <Input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={value || ""}
                            onChange={(e) => setTargetAmount(t.key, e.target.value)}
                            className="h-8 w-full"
                            aria-label={`Amount for ${t.label}`}
                          />
                        </div>
                      ) : selected ? (
                        <p className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
                          {formatTaka(t.available)}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-xs text-subtle">Not selected · ৳0</p>
                      )}
                      {selected && tooMuch ? (
                        <p className="mt-1 text-xs text-danger">Exceeds available</p>
                      ) : null}
                    </div>
                  </div>
                );
              })}
              {initial.targets.length === 0 ? (
                <p className="px-3 py-4 text-sm text-muted">
                  Nothing left to allocate — this BMR has no unpaid obligations.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <div className="rounded-md border border-edge">
              <div className="border-b border-edge px-4 py-2.5 text-sm">
                <span className="text-muted">Current Payment </span>
                <span className="font-semibold text-foreground">{formatTaka(paymentAmount)}</span>
                <span className="text-muted"> · {METHODS.find((m) => m.value === method)?.label} · {paymentDate}</span>
              </div>
              <ul className="divide-y divide-edge">
                {selectedTargets.map((t) => (
                  <li key={t.key} className="flex items-center justify-between px-4 py-2 text-sm">
                    <span className="text-foreground">{t.label}</span>
                    <span className="font-medium tabular-nums text-foreground">{formatTaka(selection[t.key])}</span>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between border-t border-edge bg-surface-muted px-4 py-2.5 text-sm font-semibold">
                <span className="text-foreground">Total allocated</span>
                <span className="tabular-nums text-foreground">{formatTaka(allocatedPaymentAmount)}</span>
              </div>
            </div>
            {notes ? <p className="text-sm text-muted">Notes: {notes}</p> : null}
            <ActionError error={error} />
          </div>
        ) : null}
      </div>

      <div className="mt-6 flex items-center justify-between border-t border-edge pt-4">
        <Button type="button" variant="secondary" onClick={() => (step === 0 ? router.back() : setStep(step - 1))}>
          {step === 0 ? "Back" : "Previous"}
        </Button>
        {step < 3 ? (
          <Button type="button" onClick={() => setStep(step + 1)} disabled={!canNext}>
            Continue
          </Button>
        ) : (
          <Button type="button" onClick={submit} disabled={busy || !canNext}>
            {busy ? "Recording…" : "Record Payment"}
          </Button>
        )}
      </div>
    </div>
  );
}