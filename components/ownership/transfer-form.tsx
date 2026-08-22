"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ownershipTransferAction } from "@/app/actions/ownership";
import { searchCustomersAction, searchLedgerAction } from "@/app/actions/search";
import type { ActionResult } from "@/lib/server/errors";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/dialog";
import { formatTaka } from "@/utils/format";

export function TransferForm({ initialBmr }: { initialBmr?: { id: string; number: number } | null }) {
  const router = useRouter();
  const [bmrQuery, setBmrQuery] = useState("");
  const [bmrResults, setBmrResults] = useState<{ bmr_id: string; bmr_number: number; remaining: number }[]>([]);
  const [searchingBmr, setSearchingBmr] = useState(false);
  const [bmr, setBmr] = useState<{ id: string; number: number } | null>(initialBmr ?? null);

  const [customerQuery, setCustomerQuery] = useState("");
  const [customerResults, setCustomerResults] = useState<{ id: string; full_name: string; phone: string | null }[]>([]);
  const [searchingCustomer, setSearchingCustomer] = useState(false);
  const [customer, setCustomer] = useState<{ id: string; full_name: string } | null>(null);

  const [transferDate, setTransferDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const valid = !!bmr && !!customer && !!transferDate;

  async function searchBmr(e: React.FormEvent) {
    e.preventDefault();
    if (!bmrQuery.trim()) return;
    setSearchingBmr(true);
    setError(null);
    const result = await searchLedgerAction(bmrQuery.trim(), { pageSize: 8 });
    if (!result.ok) {
      setSearchingBmr(false);
      setError(result.error.message);
      return;
    }
    setBmrResults(result.data);
    setSearchingBmr(false);
  }

  async function searchCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!customerQuery.trim()) return;
    setSearchingCustomer(true);
    setError(null);
    const result = await searchCustomersAction(customerQuery.trim(), { pageSize: 8 });
    if (!result.ok) {
      setSearchingCustomer(false);
      setError(result.error.message);
      return;
    }
    setCustomerResults(result.data);
    setSearchingCustomer(false);
  }

  async function submit() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const result: ActionResult<{ historyId: string }> = await ownershipTransferAction({
      bmrId: bmr!.id,
      newOwnerCustomerId: customer!.id,
      transferDate,
      notes: notes || null,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/ownership/transfers`);
  }

  return (
    <div className="rounded-lg border border-edge bg-surface p-5">
      <div className="space-y-5">
        <div className="space-y-2">
          <p className="text-[13px] font-medium text-foreground">BMR to transfer *</p>
          {bmr ? (
            <div className="flex items-center justify-between rounded-md border border-edge bg-surface-muted px-4 py-3 text-sm">
              <div>
                <p className="font-semibold text-foreground">BMR {bmr.number}</p>
              </div>
              <button type="button" className="text-xs text-muted underline underline-offset-4 hover:text-foreground" onClick={() => setBmr(null)}>
                Change
              </button>
            </div>
          ) : (
            <>
              <form onSubmit={searchBmr} className="flex gap-2">
                <Field className="flex-1">
                  <Input placeholder="BMR number" value={bmrQuery} onChange={(e) => setBmrQuery(e.target.value)} inputMode="numeric" />
                </Field>
                <Button type="submit" variant="secondary" disabled={searchingBmr}>
                  {searchingBmr ? "…" : "Find"}
                </Button>
              </form>
              {bmrResults.length > 0 ? (
                <ul className="divide-y divide-edge rounded-md border border-edge">
                  {bmrResults.map((r) => (
                    <li key={r.bmr_id}>
                      <button
                        type="button"
                        onClick={() => setBmr({ id: r.bmr_id, number: r.bmr_number })}
                        className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm hover:bg-surface-muted"
                      >
                        <span className="font-semibold text-foreground">BMR {r.bmr_number}</span>
                        <span className="text-xs text-muted">Remaining {formatTaka(r.remaining)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>

        <div className="space-y-2">
          <p className="text-[13px] font-medium text-foreground">New owner *</p>
          {customer ? (
            <div className="flex items-center justify-between rounded-md border border-edge bg-surface-muted px-4 py-3 text-sm">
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
                <Field className="flex-1">
                  <Input placeholder="Name, phone or ID" value={customerQuery} onChange={(e) => setCustomerQuery(e.target.value)} />
                </Field>
                <Button type="submit" variant="secondary" disabled={searchingCustomer}>
                  {searchingCustomer ? "…" : "Find"}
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

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Transfer date *">
            <Input type="date" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} />
          </Field>
          <Field label="Notes">
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </Field>
        </div>

        <ActionError error={error} />

        <div className="flex justify-end border-t border-edge pt-4">
          <Button type="button" onClick={() => setConfirm(true)} disabled={!valid}>
            Review transfer
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={submit}
        title="Transfer ownership?"
        confirmLabel="Confirm transfer"
        busy={busy}
      >
        <p>
          <strong>BMR {bmr?.number}</strong> ownership moves to <strong>{customer?.full_name}</strong>.
          The ownership history records the change.
        </p>
        <p className="text-xs text-muted">This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}