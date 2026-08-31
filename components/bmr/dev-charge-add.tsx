"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { devChargeCreateAction } from "@/app/actions/dev-charge";
import type { ActionResult } from "@/lib/server/errors";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";

const initialState: ActionResult<{ chargeId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

export function DevChargeAddSheet({
  bmrId,
  open,
  onClose,
}: {
  bmrId: string;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(devChargeCreateAction, initialState);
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
      title="Add development charge"
      maxWidth="max-w-md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="dev-charge-form" disabled={pending}>
            {pending ? "Saving…" : "Add Charge"}
          </Button>
        </>
      }
    >
      <form id="dev-charge-form" action={formAction} className="space-y-4">
        <input type="hidden" name="bmrId" value={bmrId} />
        <Field label="Label">
          <Input name="label" maxLength={200} placeholder="e.g. Registration fee" />
        </Field>
        <Field label="Amount due (৳) *" error={errorMessage}>
          <Input name="amountDue" type="number" min="0.01" step="0.01" required placeholder="0.00" />
        </Field>
        <ActionError error={errorMessage} />
      </form>
    </CenteredDialog>
  );
}