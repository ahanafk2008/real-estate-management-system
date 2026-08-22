"use client";

import { useRouter } from "next/navigation";
import { useEffect, useActionState } from "react";
import { customerCreateAction } from "@/app/actions/customer";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";

const initialState: ActionResult<{ customerId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

export default function CustomerForm() {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(customerCreateAction, initialState);

  useEffect(() => {
    if (state?.ok) {
      router.push(`/customers/${state.data.customerId}`);
    }
  }, [state, router]);

  const errorMessage = state && !state.ok ? (state.error?.message ?? null) : null;

  return (
    <form action={formAction} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name *" error={errorMessage}>
          <Input name="fullName" required maxLength={200} />
        </Field>
        <Field label="Phone *">
          <Input name="phone" required maxLength={30} />
        </Field>
        <Field label="Father's name">
          <Input name="fatherName" maxLength={200} />
        </Field>
        <Field label="Mother's name">
          <Input name="motherName" maxLength={200} />
        </Field>
        <Field label="NID">
          <Input name="nid" maxLength={50} />
        </Field>
        <Field label="Date of birth">
          <Input name="dateOfBirth" type="date" />
        </Field>
        <Field label="Email">
          <Input name="email" type="email" maxLength={200} />
        </Field>
        <Field label="Alternate phone">
          <Input name="alternatePhone" maxLength={30} />
        </Field>
        <Field label="Profession">
          <Input name="profession" maxLength={200} />
        </Field>
        <Field label="Address" className="sm:col-span-2">
          <Input name="address" maxLength={500} />
        </Field>
      </div>
      <ActionError error={errorMessage} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Create Customer"}
        </Button>
      </div>
    </form>
  );
}