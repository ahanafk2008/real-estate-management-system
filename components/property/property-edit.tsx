"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { propertyUpdateAction } from "@/app/actions/property";
import type { ActionResult } from "@/lib/server/errors";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";

const initialState: ActionResult<{ propertyId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

export function PropertyEditSheet({
  property,
  plotNumber,
  projectName,
  open,
  onClose,
}: {
  property: {
    id: string;
    plot_number: string;
    size: number | null;
    size_unit: string | null;
    price: number | null;
    notes: string | null;
  };
  plotNumber: string;
  projectName: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(propertyUpdateAction, initialState);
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
      maxWidth="max-w-xl"
      title="Edit Property"
      footer={
        <>
          <Button type="button" variant="secondary" className="min-h-11 sm:min-h-0" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="property-edit-form" className="min-h-11 sm:min-h-0" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <div className="border-b border-edge-soft pb-3">
        <p className="truncate font-serif text-[15.5px] leading-tight text-foreground">Plot {plotNumber}</p>
        <p className="mt-0.5 truncate text-[12.5px] text-muted">{projectName ?? "—"}</p>
      </div>
      <form id="property-edit-form" action={formAction} className="mt-4 space-y-4">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">Property Information</p>
        <input type="hidden" name="id" value={property.id} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Size" error={errorMessage}>
            <Input name="size" type="number" min="0" step="any" defaultValue={property.size ?? ""} />
          </Field>
          <Field label="Size unit">
            <Input name="sizeUnit" maxLength={50} defaultValue={property.size_unit ?? ""} />
          </Field>
          <Field label="Price (৳)" hint="Leave blank if the price is not stated">
            <Input name="price" type="number" min="0" step="any" defaultValue={property.price ?? ""} />
          </Field>
        </div>
        <Field label="Notes">
          <Input name="notes" maxLength={1000} defaultValue={property.notes ?? ""} />
        </Field>
        <ActionError error={errorMessage} />
      </form>
    </CenteredDialog>
  );
}