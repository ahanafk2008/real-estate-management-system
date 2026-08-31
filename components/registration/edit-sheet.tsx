"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { registrationChargeUpdateAction } from "@/app/actions/registration-charge";
import type { ActionResult } from "@/lib/server/errors";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, ActionError } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import {
  REGISTRATION_CHARGE_TYPES,
  REGISTRATION_CHARGE_TYPE_LABELS,
  registrationChargeTypeLabel,
} from "@/lib/registrations/display";

const initialState: ActionResult<{ chargeId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

export interface RegistrationChargeEditTarget {
  id: string;
  chargeType: string;
  description: string | null;
  amount: number;
  paidAmount: number;
  dueDate: string | null;
  bmrNumber: number | null;
}

export function RegistrationChargeEditSheet({
  charge,
  open,
  onClose,
}: {
  charge: RegistrationChargeEditTarget | null;
  open: boolean;
  onClose: () => void;
}) {
  if (!charge) return null;
  // Remount on every open/charge change so the amount input re-initialises
  // from the server-authoritative row without setState-in-effect sync.
  return (
    <RegistrationChargeEditSheetInner
      key={`${charge.id}:${open ? "open" : "closed"}`}
      charge={charge}
      open={open}
      onClose={onClose}
    />
  );
}

function RegistrationChargeEditSheetInner({
  charge,
  open,
  onClose,
}: {
  charge: RegistrationChargeEditTarget;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(registrationChargeUpdateAction, initialState);
  const errorMessage = state && !state.ok ? (state.error?.message ?? null) : null;
  const [amountInput, setAmountInput] = useState(charge.amount.toFixed(2));

  useEffect(() => {
    if (state.ok) {
      onClose();
      router.refresh();
    }
  }, [state, onClose, router]);

  const parsed = Number(amountInput);
  const newAmount = Number.isFinite(parsed) && amountInput !== "" ? parsed : null;
  const belowPaid = newAmount !== null && newAmount < charge.paidAmount;
  const resultingOutstanding =
    newAmount !== null && !belowPaid ? Math.max(newAmount - charge.paidAmount, 0) : null;
  const invalid = newAmount === null || newAmount <= 0;

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      title="Edit registration charge"
      maxWidth="max-w-md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="registration-charge-edit-form" disabled={pending || belowPaid || invalid}>
            {pending ? "Saving…" : "Save Changes"}
          </Button>
        </>
      }
    >
      <form id="registration-charge-edit-form" action={formAction} className="space-y-4">
        <input type="hidden" name="chargeId" value={charge.id} />
        <div className="grid grid-cols-2 gap-3 rounded-[10px] border border-edge-soft bg-surface-muted px-4 py-3">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Current amount</p>
            <p className="mt-0.5 text-[14px] font-medium text-foreground">
              <Money value={charge.amount} />
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Amount already paid</p>
            <p className="mt-0.5 text-[14px] font-medium text-foreground">
              <Money value={charge.paidAmount} tone="positive" />
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">New amount</p>
            <p className="mt-0.5 text-[14px] font-medium text-foreground">
              {newAmount !== null && !invalid ? <Money value={newAmount} /> : "—"}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Resulting outstanding</p>
            <p className="mt-0.5 text-[14px] font-medium text-foreground">
              {resultingOutstanding !== null ? (
                <Money value={resultingOutstanding} tone={resultingOutstanding > 0 ? "brick" : "positive"} />
              ) : (
                "—"
              )}
            </p>
          </div>
        </div>
        <p className="text-[12px] text-muted">
          Posted payments are never edited. The outstanding balance is recalculated from the payment ledger after
          saving; every change is written to the audit log.
        </p>

        <Field label="Charge type *">
          <Select name="chargeType" required defaultValue={charge.chargeType}>
            {!REGISTRATION_CHARGE_TYPES.includes(charge.chargeType as never) ? (
              <option value={charge.chargeType}>{registrationChargeTypeLabel(charge.chargeType)}</option>
            ) : null}
            {REGISTRATION_CHARGE_TYPES.map((t) => (
              <option key={t} value={t}>
                {REGISTRATION_CHARGE_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Description">
          <Input name="description" maxLength={500} defaultValue={charge.description ?? ""} />
        </Field>
        <Field
          label="New amount (৳) *"
          error={belowPaid ? `New amount cannot be below the already-paid amount (৳${charge.paidAmount.toFixed(2)}).` : errorMessage}
        >
          <Input
            name="amount"
            type="number"
            min="0.01"
            step="0.01"
            required
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
          />
        </Field>
        {belowPaid ? (
          <p className="rounded-[8px] border border-brick/30 bg-brick/5 px-3 py-2 text-[12.5px] text-brick">
            A payable amount cannot silently drop below what the customer has already paid. Record a refund or a
            controlled correction through the payment ledger first, then adjust this charge.
          </p>
        ) : null}
        <Field label="Reason for this correction *">
          <Input name="reason" maxLength={500} required placeholder="Recorded in the audit history" />
        </Field>
        <Field label="Due date">
          <Input name="dueDate" type="date" defaultValue={charge.dueDate ?? ""} />
        </Field>
        <ActionError error={belowPaid ? null : errorMessage} />

      </form>
    </CenteredDialog>
  );
}
