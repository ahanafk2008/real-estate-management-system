"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { bmrCreateAction } from "@/app/actions/bmr";
import { searchCustomersAction } from "@/app/actions/search";
import type { ProjectRow } from "@/lib/repositories/project.repository";
import type { ActionResult } from "@/lib/server/errors";
import { Stepper } from "@/components/ui/stepper";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, ActionError } from "@/components/ui/input";
import { formatTaka } from "@/utils/format";

export function CreateBmrWizard({
  projects,
  initialCustomer,
}: {
  projects: ProjectRow[];
  initialCustomer?: { id: string; full_name: string };
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerResults, setCustomerResults] = useState<{ id: string; full_name: string; phone: string | null }[]>([]);
  const [searching, setSearching] = useState(false);
  const [customer, setCustomer] = useState<{ id: string; full_name: string } | null>(initialCustomer ?? null);
  const [projectId, setProjectId] = useState("");
  const [installmentAmount, setInstallmentAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const steps = ["Customer", "Project & installment", "Review"];
  const amount = Number(installmentAmount) || 0;
  const project = projects.find((p) => p.id === projectId);

  async function searchCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!customerQuery.trim()) return;
    setSearching(true);
    setError(null);
    const result = await searchCustomersAction(customerQuery.trim(), { pageSize: 8 });
    if (!result.ok) {
      setSearching(false);
      setError(result.error.message);
      return;
    }
    setCustomerResults(result.data);
    setSearching(false);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    const result: ActionResult<{ bmrId: string }> = await bmrCreateAction({
      customerId: customer!.id,
      projectId,
      installmentAmount: String(amount),
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/bmrs/${result.data.bmrId}`);
  }

  return (
    <div className="rounded-lg border border-edge bg-surface p-5">
      <Stepper steps={steps} current={step} />

      <div className="mt-6">
        {step === 0 ? (
          <div className="space-y-3">
            {customer ? (
              <div className="flex items-center justify-between rounded-md border border-edge px-4 py-3">
                <div>
                  <p className="font-semibold text-foreground">{customer.full_name}</p>
                </div>
                <button type="button" className="text-xs text-muted underline underline-offset-4 hover:text-foreground" onClick={() => setCustomer(null)}>
                  Change
                </button>
              </div>
            ) : (
              <>
                <form onSubmit={searchCustomer} className="flex gap-2">
                  <Field label="Find customer" className="flex-1">
                    <Input
                      placeholder="Name, phone or ID"
                      value={customerQuery}
                      onChange={(e) => setCustomerQuery(e.target.value)}
                    />
                  </Field>
                  <Button type="submit" variant="secondary" className="mt-6" disabled={searching}>
                    {searching ? "Searching…" : "Find"}
                  </Button>
                </form>
                {customerResults.length > 0 ? (
                  <ul className="divide-y divide-edge rounded-md border border-edge">
                    {customerResults.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => setCustomer({ id: c.id, full_name: c.full_name })}
                          className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm hover:bg-surface-muted"
                        >
                          <span className="font-semibold text-foreground">{c.full_name}</span>
                          <span className="text-xs text-muted">{c.phone ?? "—"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Project *">
              <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Select project…</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Installment amount (৳) *">
              <Input type="number" min="0.01" step="0.01" value={installmentAmount} onChange={(e) => setInstallmentAmount(e.target.value)} placeholder="0.00" />
            </Field>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="rounded-md border border-edge">
            <div className="border-b border-edge px-4 py-2.5 text-sm">
              <span className="text-muted">Customer </span>
              <span className="font-semibold text-foreground">{customer?.full_name}</span>
            </div>
            <div className="border-b border-edge px-4 py-2.5 text-sm">
              <span className="text-muted">Project </span>
              <span className="font-semibold text-foreground">{project?.name ?? "—"}</span>
            </div>
            <div className="px-4 py-2.5 text-sm">
              <span className="text-muted">Installment amount </span>
              <span className="font-semibold tabular-nums text-foreground">{formatTaka(amount)}</span>
            </div>
          </div>
        ) : null}
      </div>

      <ActionError error={error} />
      <div className="mt-6 flex items-center justify-between border-t border-edge pt-4">
        <Button type="button" variant="secondary" onClick={() => (step === 0 ? router.back() : setStep(step - 1))}>
          {step === 0 ? "Back" : "Previous"}
        </Button>
        {step < 2 ? (
          <Button
            type="button"
            onClick={() => setStep(step + 1)}
            disabled={(step === 0 && !customer) || (step === 1 && (!projectId || amount <= 0))}
          >
            Continue
          </Button>
        ) : (
          <Button type="button" onClick={submit} disabled={busy}>
            {busy ? "Creating…" : "Create BMR"}
          </Button>
        )}
      </div>
    </div>
  );
}