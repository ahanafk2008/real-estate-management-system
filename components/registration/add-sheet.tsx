"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { registrationChargeCreateAction } from "@/app/actions/registration-charge";
import type { ActionResult } from "@/lib/server/errors";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, ActionError } from "@/components/ui/input";
import {
  REGISTRATION_CHARGE_TYPES,
  REGISTRATION_CHARGE_TYPE_LABELS,
} from "@/lib/registrations/display";

const initialState: ActionResult<{ chargeId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

export function RegistrationChargeAddSheet({
  bmrId,
  open,
  onClose,
}: {
  bmrId: string;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(registrationChargeCreateAction, initialState);
  const errorMessage = state && !state.ok ? (state.error?.message ?? null) : null;

  useEffect(() => {
    if (state.ok) {
      onClose();
      router.refresh();
    }
  }, [state, onClose, router]);

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      title="Add registration charge"
      maxWidth="max-w-md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="registration-charge-form" disabled={pending}>
            {pending ? "Saving…" : "Add Charge"}
          </Button>
        </>
      }
    >
      <form id="registration-charge-form" action={formAction} className="space-y-4">
        <input type="hidden" name="bmrId" value={bmrId} />
        <Field label="Charge type *">
          <Select name="chargeType" required defaultValue="">
            <option value="" disabled>
              Select a charge type…
            </option>
            {REGISTRATION_CHARGE_TYPES.map((t) => (
              <option key={t} value={t}>
                {REGISTRATION_CHARGE_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Description">
          <Input name="description" maxLength={500} placeholder="e.g. Sub-registration office fee" />
        </Field>
        <Field label="Amount (৳) *" error={errorMessage}>
          <Input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" />
        </Field>
        <Field label="Due date">
          <Input name="dueDate" type="date" />
        </Field>
        <ActionError error={errorMessage} />
      </form>
    </CenteredDialog>
  );
}
