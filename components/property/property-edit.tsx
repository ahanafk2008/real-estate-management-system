"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { propertyUpdateAction } from "@/app/actions/property";
import type { ActionResult } from "@/lib/server/errors";
import { BottomSheet } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";

const initialState: ActionResult<{ propertyId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

export function PropertyEditSheet({
  property,
  open,
  onClose,
}: {
  property: {
    id: string;
    size: number | null;
    size_unit: string | null;
    price: number;
    notes: string | null;
  };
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
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Edit property information"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="property-edit-form" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <form id="property-edit-form" action={formAction} className="space-y-4">
        <input type="hidden" name="id" value={property.id} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Size" error={errorMessage}>
            <Input name="size" type="number" min="0" step="any" defaultValue={property.size ?? ""} />
          </Field>
          <Field label="Size unit">
            <Input name="sizeUnit" maxLength={50} defaultValue={property.size_unit ?? ""} />
          </Field>
          <Field label="Price (৳)">
            <Input name="price" type="number" min="0" step="any" defaultValue={property.price} />
          </Field>
        </div>
        <Field label="Notes">
          <Input name="notes" maxLength={1000} defaultValue={property.notes ?? ""} />
        </Field>
        <ActionError error={errorMessage} />
      </form>
    </BottomSheet>
  );
}