"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { customerUpdateAction } from "@/app/actions/customer";
import type { ActionResult } from "@/lib/server/errors";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";

const initialState: ActionResult<{ customerId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

export function CustomerEditSheet({
  customer,
  open,
  onClose,
}: {
  customer: {
    id: string;
    full_name: string;
    father_name: string | null;
    mother_name: string | null;
    date_of_birth: string | null;
    phone: string;
    alternate_phone: string | null;
    email: string | null;
    nid: string | null;
    address: string | null;
    profession: string | null;
  };
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(customerUpdateAction, initialState);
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
      title="Edit customer information"
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="customer-edit-form" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <form id="customer-edit-form" action={formAction} className="space-y-4">
        <input type="hidden" name="id" value={customer.id} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name *" error={errorMessage}>
            <Input name="fullName" required maxLength={200} defaultValue={customer.full_name} />
          </Field>
          <Field label="Phone *">
            <Input name="phone" required maxLength={30} defaultValue={customer.phone} />
          </Field>
          <Field label="Father's name">
            <Input name="fatherName" maxLength={200} defaultValue={customer.father_name ?? ""} />
          </Field>
          <Field label="Mother's name">
            <Input name="motherName" maxLength={200} defaultValue={customer.mother_name ?? ""} />
          </Field>
          <Field label="NID">
            <Input name="nid" maxLength={50} defaultValue={customer.nid ?? ""} />
          </Field>
          <Field label="Date of birth">
            <Input name="dateOfBirth" type="date" defaultValue={customer.date_of_birth ?? ""} />
          </Field>
          <Field label="Email">
            <Input name="email" type="email" maxLength={200} defaultValue={customer.email ?? ""} />
          </Field>
          <Field label="Alternate phone">
            <Input name="alternatePhone" maxLength={30} defaultValue={customer.alternate_phone ?? ""} />
          </Field>
          <Field label="Profession">
            <Input name="profession" maxLength={200} defaultValue={customer.profession ?? ""} />
          </Field>
          <Field label="Address" className="sm:col-span-2">
            <Input name="address" maxLength={500} defaultValue={customer.address ?? ""} />
          </Field>
        </div>
        <ActionError error={errorMessage} />
      </form>
    </CenteredDialog>
  );
}