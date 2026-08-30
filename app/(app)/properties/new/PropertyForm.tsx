"use client";

import { useRouter } from "next/navigation";
import { useEffect, useActionState } from "react";
import { propertyCreateAction } from "@/app/actions/property";
import type { ActionResult } from "@/lib/server/errors";
import type { ProjectRow } from "@/lib/repositories/project.repository";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea, ActionError } from "@/components/ui/input";

const initialState: ActionResult<{ propertyId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

export default function PropertyForm({ projects }: { projects: ProjectRow[] }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(propertyCreateAction, initialState);

  useEffect(() => {
    if (state?.ok) {
      router.push("/properties");
    }
  }, [state, router]);

  const errorMessage = state && !state.ok ? (state.error?.message ?? null) : null;

  return (
    <form action={formAction} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Project *" className="sm:col-span-2">
          <Select name="projectId" required defaultValue="">
            <option value="" disabled>
              Select a project…
            </option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Plot / property number *" error={errorMessage}>
          <Input name="plotNumber" required maxLength={100} />
        </Field>
        <Field label="Status *">
          <Select name="status" defaultValue="AVAILABLE">
            <option value="AVAILABLE">AVAILABLE</option>
            <option value="BOOKED">BOOKED</option>
            <option value="SOLD">SOLD</option>
          </Select>
        </Field>
        <Field label="Size">
          <Input name="size" type="number" min="0" step="0.01" />
        </Field>
        <Field label="Size unit" hint="e.g. katha, decimal">
          <Input name="sizeUnit" maxLength={50} />
        </Field>
        <Field label="Price *" hint="Base price for this plot">
          <Input name="price" type="number" min="0" step="0.01" required />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea name="notes" maxLength={1000} />
        </Field>
      </div>
      <ActionError error={errorMessage} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Create Property"}
        </Button>
      </div>
    </form>
  );
}