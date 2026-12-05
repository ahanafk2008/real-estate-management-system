"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { customerUpdateAction } from "@/app/actions/customer";
import type { ActionResult } from "@/lib/server/errors";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";
import { cn } from "@/utils/format";

const initialState: ActionResult<{ customerId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

export interface CustomerEditPhone {
  id?: string;
  phone_number: string;
  is_primary?: boolean;
  label?: string | null;
}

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
    phones: CustomerEditPhone[];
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

  // Phone rows start from the normalized (authoritative) phone set.
  const [phoneRows, setPhoneRows] = useState<Array<{ key: number; id?: string; value: string; isPrimary: boolean }>>(
    () =>
      customer.phones.length > 0
        ? customer.phones.map((p, idx) => ({
            key: idx,
            id: p.id,
            value: p.phone_number,
            isPrimary: p.is_primary ?? idx === 0,
          }))
        : [{ key: 0, value: "", isPrimary: true }]
  );

  useEffect(() => {
    if (state.ok) {
      onClose();
      router.refresh();
    }
  }, [state, onClose, router]);

  const updateRow = (key: number, patch: Partial<{ value: string; isPrimary: boolean }>) => {
    setPhoneRows((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const makePrimary = (key: number) => {
    setPhoneRows((rows) => rows.map((r) => ({ ...r, isPrimary: r.key === key })));
  };
  const removeRow = (key: number) => {
    setPhoneRows((rows) => {
      const next = rows.filter((r) => r.key !== key);
      if (next.length > 0 && !next.some((r) => r.isPrimary)) next[0] = { ...next[0], isPrimary: true };
      return next;
    });
  };
  const addRow = () => {
    setPhoneRows((rows) => [
      ...rows,
      { key: Math.max(-1, ...rows.map((r) => r.key)) + 1, value: "", isPrimary: rows.length === 0 },
    ]);
  };

  const phonesJson = JSON.stringify(
    phoneRows
      .filter((r) => r.value.trim().length > 0)
      .map((r) => ({ id: r.id, phone_number: r.value.trim(), is_primary: r.isPrimary }))
  );

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      title="Edit customer information"
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button type="button" variant="secondary" className="min-h-11 sm:min-h-0" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="customer-edit-form" className="min-h-11 sm:min-h-0" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <form id="customer-edit-form" action={formAction} className="space-y-4">
        <input type="hidden" name="id" value={customer.id} />
        <input type="hidden" name="phones" value={phonesJson} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name *" error={errorMessage}>
            <Input name="fullName" required maxLength={200} defaultValue={customer.full_name} />
          </Field>
          <Field label="Email">
            <Input name="email" type="email" maxLength={200} defaultValue={customer.email ?? ""} />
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
          <Field label="Profession">
            <Input name="profession" maxLength={200} defaultValue={customer.profession ?? ""} />
          </Field>
          <Field label="Address" className="sm:col-span-2">
            <Input name="address" maxLength={500} defaultValue={customer.address ?? ""} />
          </Field>
        </div>

        <div className="rounded-[10px] border border-edge-soft bg-surface-muted px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">Phone numbers</p>
            <Button type="button" size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={addRow}>
              Add phone
            </Button>
          </div>
          <div className="mt-2 space-y-2">
            {phoneRows.map((row) => (
              <div key={row.key} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => makePrimary(row.key)}
                  title={row.isPrimary ? "Primary phone" : "Set as primary"}
                  className={cn(
                    "min-h-11 shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium sm:min-h-0",
                    row.isPrimary
                      ? "border-accent/40 bg-accent-wash text-accent"
                      : "border-edge bg-surface text-muted hover:text-foreground"
                  )}
                >
                  {row.isPrimary ? "Primary" : "Set primary"}
                </button>
                <Input
                  value={row.value}
                  maxLength={30}
                  placeholder="Phone number"
                  onChange={(e) => updateRow(row.key, { value: e.target.value })}
                />
                <button
                  type="button"
                  onClick={() => removeRow(row.key)}
                  aria-label="Remove phone"
                  className="min-h-11 shrink-0 rounded px-2 py-1 text-[12px] font-medium text-brick hover:bg-brick/10 sm:min-h-0"
                >
                  Remove
                </button>
              </div>
            ))}
            {phoneRows.length === 0 ? (
              <p className="text-[12.5px] text-muted">No phone numbers — the customer will have zero phones.</p>
            ) : null}
          </div>
        </div>
        <ActionError error={errorMessage} />
      </form>
    </CenteredDialog>
  );
}