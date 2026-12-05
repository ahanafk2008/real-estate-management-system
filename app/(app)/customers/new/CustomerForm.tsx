"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useActionState, useId } from "react";
import { customerCreateAction } from "@/app/actions/customer";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea, ActionError } from "@/components/ui/input";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Icon } from "@/components/layout/icons";
import { cn } from "@/utils/format";

const initialState: ActionResult<{ customerId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

interface PhoneRow {
  key: number;
  value: string;
  isPrimary: boolean;
}

/** Text input with a correctly associated label (Field generates the id, we forward it to the control). */
function TextField({
  label,
  error,
  hint,
  className,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "id"> & {
  label: string;
  error?: string | null;
  hint?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} error={error} hint={hint} className={className}>
      <Input id={id} {...props} />
    </Field>
  );
}

/** Textarea variant of TextField. */
function TextAreaField({
  label,
  error,
  hint,
  className,
  ...props
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "id"> & {
  label: string;
  error?: string | null;
  hint?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} error={error} hint={hint} className={className}>
      <Textarea id={id} rows={2} className={cn("min-h-[72px] resize-y", className)} {...props} />
    </Field>
  );
}

export default function CustomerForm() {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(customerCreateAction, initialState);
  const [phoneRows, setPhoneRows] = useState<PhoneRow[]>([{ key: 0, value: "", isPrimary: true }]);

  useEffect(() => {
    if (state?.ok) {
      router.push(`/customers/${state.data.customerId}`);
    }
  }, [state, router]);

  const errorMessage = state && !state.ok ? (state.error?.message ?? null) : null;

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
      .map((r) => ({ phone_number: r.value.trim(), is_primary: r.isPrimary }))
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="New Customer"
        subtitle="Create a customer record"
        backHref="/customers"
        actions={
          <>
            <Button type="button" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => router.back()} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" form="customer-create-form" className="min-h-11 sm:min-h-0" disabled={pending}>
              {pending ? "Saving…" : "Create Customer"}
            </Button>
          </>
        }
      />

      <form id="customer-create-form" action={formAction} className="space-y-5">
        <input type="hidden" name="phones" value={phonesJson} />

        <Card>
          <CardHeader
            title="Customer information"
            description="Basic identity and personal details"
          />
          <div className="grid gap-4 px-4 py-4 sm:grid-cols-2 sm:px-5 sm:py-5">
            <TextField label="Full name *" name="fullName" required maxLength={200} error={errorMessage} />
            <TextField label="NID" name="nid" maxLength={50} placeholder="National ID number" />
            <TextField label="Father's name" name="fatherName" maxLength={200} />
            <TextField label="Mother's name" name="motherName" maxLength={200} />
            <TextField label="Date of birth" name="dateOfBirth" type="date" />
            <TextField label="Profession" name="profession" maxLength={200} />
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Contact information"
            description="How this customer can be contacted"
          />
          <div className="space-y-4 px-4 py-4 sm:px-5 sm:py-5">
            <TextField label="Email" name="email" type="email" maxLength={200} placeholder="name@example.com" />
            <TextAreaField label="Address" name="address" maxLength={500} placeholder="House, road, area, city" />

            <div className="rounded-[10px] border border-edge-soft bg-surface-muted px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">Phone numbers</p>
                  <p className="mt-0.5 text-[12px] text-muted">Mark one number as the customer&rsquo;s primary contact.</p>
                </div>
                <Button type="button" size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={addRow}>
                  <Icon name="plus" className="h-3.5 w-3.5" />
                  Add phone number
                </Button>
              </div>

              {phoneRows.length > 0 ? (
                <ul className="mt-3 space-y-2.5" aria-label="Phone numbers">
                  {phoneRows.map((row, index) => (
                    <li key={row.key} className="rounded-[7px] border border-edge-soft bg-surface p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
                          Phone {index + 1}
                        </p>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => makePrimary(row.key)}
                            aria-pressed={row.isPrimary}
                            title={row.isPrimary ? "Primary phone" : "Set as primary"}
                            className={cn(
                              "min-h-11 shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-0",
                              row.isPrimary
                                ? "border-accent/40 bg-accent-wash text-accent"
                                : "border-edge bg-surface text-muted hover:text-foreground"
                            )}
                          >
                            {row.isPrimary ? "Primary" : "Set primary"}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeRow(row.key)}
                            aria-label={`Remove phone ${index + 1}`}
                            title="Remove"
                            className="min-h-11 min-w-11 shrink-0 rounded p-1.5 text-brick hover:bg-brick/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-0 sm:min-w-0"
                          >
                            <Icon name="trash" className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <Input
                        value={row.value}
                        maxLength={30}
                        placeholder="+880 1XXXXXXXXX"
                        aria-label={`Phone number ${index + 1}${row.isPrimary ? " (primary)" : ""}`}
                        onChange={(e) => updateRow(row.key, { value: e.target.value })}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[12.5px] text-muted">
                  No phone numbers — the customer will have zero phones.
                </p>
              )}
            </div>
          </div>
        </Card>

        <ActionError error={errorMessage} />

        <div className="flex flex-col-reverse gap-2 border-t border-edge-soft pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted">
            Fields marked with <span className="font-medium text-brick">*</span> are required.
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => router.back()} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" className="min-h-11 sm:min-h-0" disabled={pending}>
              {pending ? "Saving…" : "Create Customer"}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}