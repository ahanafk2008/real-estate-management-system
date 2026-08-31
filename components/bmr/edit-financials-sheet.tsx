"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { bmrFinancialCorrectionAction } from "@/app/actions/financial-edit";
import type { ActionResult } from "@/lib/server/errors";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import type { LedgerRow } from "@/lib/repositories/ledger.repository";
import type { BmrRow } from "@/lib/repositories/bmr.repository";

const initialState: ActionResult<{ bmrId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

interface CategoryFields {
  payable: string;
  paid: string;
}

function parseAmount(raw: string): number | null {
  if (raw.trim() === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function EditFinancialsSheet({
  open,
  onClose,
  ledger,
  bmr,
}: {
  open: boolean;
  onClose: () => void;
  ledger: LedgerRow;
  bmr: BmrRow;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(bmrFinancialCorrectionAction, initialState);
  const [booking, setBooking] = useState<CategoryFields>({
    payable: ledger.booking_money_payable.toFixed(2),
    paid: ledger.booking_money_paid.toFixed(2),
  });
  const [installments, setInstallments] = useState<CategoryFields>({
    payable: ledger.installments_payable.toFixed(2),
    paid: ledger.installments_paid.toFixed(2),
  });
  const [devCharges, setDevCharges] = useState<CategoryFields>({
    payable: ledger.dev_charges_payable.toFixed(2),
    paid: ledger.dev_charges_paid.toFixed(2),
  });
  const [regCharges, setRegCharges] = useState<CategoryFields>({
    payable: ledger.reg_charges_payable.toFixed(2),
    paid: ledger.reg_charges_paid.toFixed(2),
  });
  const [total, setTotal] = useState<CategoryFields>({
    payable: ledger.total_payable.toFixed(2),
    paid: ledger.total_paid.toFixed(2),
  });
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (state.ok) {
      onClose();
      router.refresh();
    }
  }, [state, onClose, router]);
  const categories = [
    { label: "Booking Money", fields: booking, setFields: setBooking },
    { label: "Installments", fields: installments, setFields: setInstallments },
    { label: "Development Charges", fields: devCharges, setFields: setDevCharges },
    { label: "Registration Charges", fields: regCharges, setFields: setRegCharges },
  ];
  const fieldNames = [
    { payable: "bookingMoneyPayable", paid: "bookingMoneyPaid" },
    { payable: "installmentsPayable", paid: "installmentsPaid" },
    { payable: "devChargesPayable", paid: "devChargesPaid" },
    { payable: "regChargesPayable", paid: "regChargesPaid" },
  ];

  const categoryErrors = categories.map(({ label, fields }) => {
    const payable = parseAmount(fields.payable);
    const paid = parseAmount(fields.paid);
    if (payable === null || paid === null) return `${label}: enter both payable and paid amounts.`;
    if (payable < 0 || paid < 0) return `${label}: amounts cannot be negative.`;
    if (paid > payable) return `${label}: paid (৳${paid.toFixed(2)}) cannot exceed payable (৳${payable.toFixed(2)}).`;
    return null;
  });

  const bookingPayable = parseAmount(booking.payable);
  const bookingPaid = parseAmount(booking.paid);
  const instPayable = parseAmount(installments.payable);
  const instPaid = parseAmount(installments.paid);
  const devPayable = parseAmount(devCharges.payable);
  const devPaid = parseAmount(devCharges.paid);
  const regPayable = parseAmount(regCharges.payable);
  const regPaid = parseAmount(regCharges.paid);
  const totalPayable = parseAmount(total.payable);
  const totalPaid = parseAmount(total.paid);

  let totalError: string | null = null;
  if (totalPayable === null || totalPaid === null) {
    totalError = "Total Charges: enter both payable and paid amounts.";
  } else if (totalPayable < 0 || totalPaid < 0) {
    totalError = "Total Charges: amounts cannot be negative.";
  } else if (totalPaid > totalPayable) {
    totalError = `Total Charges: paid (৳${totalPaid.toFixed(2)}) cannot exceed payable (৳${totalPayable.toFixed(2)}).`;
  }

  const componentSumPayable =
    bookingPayable !== null && instPayable !== null && devPayable !== null && regPayable !== null
      ? bookingPayable + instPayable + devPayable + regPayable
      : null;
  const componentSumPaid =
    bookingPaid !== null && instPaid !== null && devPaid !== null && regPaid !== null
      ? bookingPaid + instPaid + devPaid + regPaid
      : null;

  const invalid = categoryErrors.some((e) => e !== null) || totalError !== null || reason.trim() === "";
  const errorMessage = state && !state.ok ? state.error?.message ?? null : null;

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      title="Edit Financials"
      maxWidth="max-w-xl"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="edit-financials-form" disabled={pending || invalid}>
            {pending ? "Saving…" : "Save Changes"}
          </Button>
        </>
      }
    >
      <form id="edit-financials-form" action={formAction} className="space-y-4">
        <input type="hidden" name="bmrId" value={bmr.id} />
        <p className="text-[13px] text-muted">
          Correct the full financial snapshot for this BMR — Payable and Paid for every category.
          Payments, receipts, allocations and refunds are never modified; corrections are recorded
          as audited adjustments in the authoritative ledger. When the installment payable changes,
          the unpaid installment schedule is regenerated to match (paid installments are preserved).
        </p>

        <div className="space-y-3">
          {categories.map(({ label, fields, setFields }, idx) => (
            <CategorySection
              key={label}
              label={label}
              fields={fields}
              onChange={(patch) => setFields((prev) => ({ ...prev, ...patch }))}
              error={categoryErrors[idx]}
              names={fieldNames[idx]}
            />
          ))}

          <CategorySection
            label="Total Charges"
            fields={total}
            onChange={(patch) => setTotal((prev) => ({ ...prev, ...patch }))}
            error={totalError}
            names={{ payable: "totalPayable", paid: "totalPaid" }}
            emphasized
            hint={
              componentSumPayable !== null && totalPayable !== null && componentSumPayable !== totalPayable
                ? `Differs from the category sum (৳${componentSumPayable.toFixed(2)}) by ৳${(totalPayable - componentSumPayable).toFixed(2)} — the difference is stored as an explicit, audited Total adjustment.`
                : null
            }
          />
        </div>

        <div className="rounded-[10px] border border-edge-soft bg-surface-muted px-4 py-3">
          <SummaryLine label="Total payable" value={totalPayable} componentSum={componentSumPayable} />
          <SummaryLine label="Total paid" value={totalPaid} componentSum={componentSumPaid} tone="positive" />
          <SummaryLine
            label="Outstanding"
            value={totalPayable !== null && totalPaid !== null ? totalPayable - totalPaid : null}
            componentSum={
              componentSumPayable !== null && componentSumPaid !== null
                ? componentSumPayable - componentSumPaid
                : null
            }
            tone={totalPayable !== null && totalPaid !== null && totalPayable - totalPaid > 0 ? "brick" : "positive"}
          />
        </div>

        <Field label="Correction reason *" error={errorMessage}>
          <Input
            name="reason"
            maxLength={500}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Recorded in the audit history"
          />
        </Field>
        <ActionError error={errorMessage} />
      </form>
    </CenteredDialog>
  );
}

function CategorySection({
  label,
  fields,
  onChange,
  error,
  names,
  emphasized,
  hint,
}: {
  label: string;
  fields: CategoryFields;
  onChange: (patch: Partial<CategoryFields>) => void;
  error: string | null;
  names: { payable: string; paid: string };
  emphasized?: boolean;
  hint?: string | null;
}) {
  const payable = parseAmount(fields.payable);
  const paid = parseAmount(fields.paid);
  const outstanding = payable !== null && paid !== null ? payable - paid : null;
  return (
    <div
      className={`rounded-[10px] border px-4 py-3 ${
        emphasized ? "border-edge bg-surface-muted" : "border-edge-soft bg-surface-muted"
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13px] font-medium text-foreground">{label}</p>
        {outstanding !== null ? (
          <p className="font-mono text-[11px] text-muted">
            Outstanding{" "}
            <Money
              value={outstanding}
              tone={outstanding > 0 ? "brick" : "positive"}
              className="inline"
            />
          </p>
        ) : null}
      </div>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Payable (৳) *">
          <Input
            name={names.payable}
            type="number"
            min="0"
            step="0.01"
            required
            value={fields.payable}
            onChange={(e) => onChange({ payable: e.target.value })}
          />
        </Field>
        <Field label="Paid (৳) *">
          <Input
            name={names.paid}
            type="number"
            min="0"
            step="0.01"
            required
            value={fields.paid}
            onChange={(e) => onChange({ paid: e.target.value })}
          />
        </Field>
      </div>
      {error ? <p className="mt-2 text-[12px] text-brick">{error}</p> : null}
      {hint ? <p className="mt-2 text-[11.5px] text-subtle">{hint}</p> : null}
    </div>
  );
}

function SummaryLine({
  label,
  value,
  componentSum,
  tone = "default",
}: {
  label: string;
  value: number | null;
  componentSum: number | null;
  tone?: "default" | "positive" | "brick";
}) {
  const adjusted = value !== null && componentSum !== null && value !== componentSum;
  return (
    <div className="flex items-center justify-between">
      <span className="font-medium text-foreground">{label}</span>
      <span className="flex items-baseline gap-2">
        {adjusted ? (
          <span className="font-mono text-[10.5px] text-subtle">(categories: ৳{componentSum?.toFixed(2)})</span>
        ) : null}
        {value !== null ? (
          <Money value={value} tone={tone} className="text-[15px] font-semibold" />
        ) : (
          <span className="text-[15px] font-semibold text-muted">—</span>
        )}
      </span>
    </div>
  );
}
