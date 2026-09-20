"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useActionState } from "react";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { Field, Input, ActionError } from "@/components/ui/input";
import { formatDate } from "@/utils/format";
import { registrationChargeVoidAction } from "@/app/actions/registration-charge";
import type { ActionResult } from "@/lib/server/errors";
import { RegistrationChargeDetailsDialog } from "./details-dialog";
import { RegistrationChargeEditSheet, type RegistrationChargeEditTarget } from "./edit-sheet";

export interface RegistrationChargeTableRowData {
  id: string;
  chargeType: string;
  chargeTypeLabel: string;
  description: string | null;
  status: string;
  amount: number;
  paidAmount: number;
  outstanding: number;
  dueDate: string | null;
  paymentState: "CANCELLED" | "PAID" | "PARTIALLY_PAID" | "UNPAID";
  bmrId: string;
  bmrNumber: number | null;
  customerName: string | null;
  createdAt: string;
}

function PaymentStatusPill({ state }: { state: RegistrationChargeTableRowData["paymentState"] }) {
  if (state === "CANCELLED") return <StatusPill status="CANCELLED" label="Voided" />;
  if (state === "PAID") return <StatusPill status="PAID" />;
  if (state === "PARTIALLY_PAID") return <StatusPill label="Partially paid" tone="pending" />;
  return <StatusPill status="UNPAID" />;
}

const voidInitialState: ActionResult<{ chargeId: string }> = {
  ok: false,
  error: { code: "VALIDATION", message: "" },
};

function VoidChargeSheet({
  charge,
  open,
  onClose,
}: {
  charge: RegistrationChargeTableRowData | null;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(registrationChargeVoidAction, voidInitialState);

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
      title="Void registration charge"
      maxWidth="max-w-md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="registration-charge-void-form" disabled={pending} variant="danger">
            {pending ? "Voiding…" : "Void Charge"}
          </Button>
        </>
      }
    >
      <form id="registration-charge-void-form" action={formAction} className="space-y-4">
        {charge ? <input type="hidden" name="chargeId" value={charge.id} /> : null}
        <p className="text-[13px] text-muted">
          Voiding marks the charge <strong className="text-foreground">CANCELLED</strong> — it is never deleted
          and stays visible in the audit history. Only charges with no recorded payments can be voided.
        </p>
        {charge ? (
          <div className="grid grid-cols-2 gap-3 rounded-[10px] border border-edge-soft bg-surface-muted px-4 py-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Charge</p>
              <p className="mt-0.5 text-[14px] font-medium text-foreground">{charge.chargeTypeLabel}</p>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Amount</p>
              <p className="mt-0.5 text-[14px] font-medium text-foreground">
                <Money value={charge.amount} />
              </p>
            </div>
          </div>
        ) : null}
        <Field label="Reason for voiding *" error={state && !state.ok ? (state.error?.message ?? null) : null}>
          <Input name="reason" maxLength={500} required placeholder="Recorded in the audit history" />
        </Field>
        <ActionError error={state && !state.ok ? (state.error?.message ?? null) : null} />
      </form>
    </CenteredDialog>
  );
}

export function RegistrationChargesTable({
  rows,
  canEdit = false,
  isAdmin = false,
  showBmr = true,
  pagination,
  addSlot,
  emptyDescription,
}: {
  rows: RegistrationChargeTableRowData[];
  /** Class A: editing a charge is a normal company operation (STAFF + ADMIN). */
  canEdit?: boolean;
  /** Class B: voiding a charge stays ADMIN-only. */
  isAdmin?: boolean;
  showBmr?: boolean;
  pagination?: { page: number; pageSize: number; total: number; basePath: string };
  addSlot?: React.ReactNode;
  emptyDescription?: string;
}) {
  const [detailsTarget, setDetailsTarget] = useState<RegistrationChargeTableRowData | null>(null);
  const [editTarget, setEditTarget] = useState<RegistrationChargeEditTarget | null>(null);
  const [voidTarget, setVoidTarget] = useState<RegistrationChargeTableRowData | null>(null);

  const toEditTarget = (r: RegistrationChargeTableRowData): RegistrationChargeEditTarget => ({
    id: r.id,
    chargeType: r.chargeType,
    description: r.description,
    amount: r.amount,
    paidAmount: r.paidAmount,
    dueDate: r.dueDate,
    bmrNumber: r.bmrNumber,
  });

  return (
    <>
      <div className="overflow-hidden rounded-lg border border-edge bg-surface">
        {rows.length === 0 ? (
          <EmptyState
            title="No registration charges"
            description={emptyDescription ?? "Registration charges appear here once one is added to a BMR."}
          />
        ) : (
          <>
            {/* Desktop table, lg+ only. Mobile users get the card list below so
                that every financial column (Customer, Paid, Outstanding, Due
                date) stays visible instead of being hidden by responsive
                classes. */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                    <th scope="col" className="px-4 py-2.5">Charge type</th>
                    {showBmr ? <th scope="col" className="px-4 py-2.5">BMR</th> : null}
                    {showBmr ? <th scope="col" className="px-4 py-2.5">Customer</th> : null}
                    <th scope="col" className="px-4 py-2.5 text-right">Amount</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Paid</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Outstanding</th>
                    <th scope="col" className="px-4 py-2.5">Due date</th>
                    <th scope="col" className="px-4 py-2.5">Status</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-edge">
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      className="transition-colors hover:bg-surface-muted"
                    >
                      <td className="px-4 py-2.5 font-semibold text-foreground">
                        <span className="block max-w-[220px] truncate">
                          {r.chargeTypeLabel}
                          {r.description ? (
                            <span className="block truncate text-[11.5px] font-normal text-muted">
                              {r.description}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      {showBmr ? (
                        <td className="px-4 py-2.5">
                          <Link
                            href={`/bmrs/${r.bmrId}`}
                            onClick={(e) => e.stopPropagation()}
                            className="text-foreground hover:underline"
                          >
                            BMR {r.bmrNumber ?? "—"}
                          </Link>
                        </td>
                      ) : null}
                      {showBmr ? (
                        <td className="px-4 py-2.5 text-muted">{r.customerName ?? "—"}</td>
                      ) : null}
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-foreground">
                        <Money value={r.amount} />
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        <Money value={r.paidAmount} tone="positive" />
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        <Money value={r.outstanding} tone={r.outstanding > 0 ? "brick" : "positive"} />
                      </td>
                      <td className="px-4 py-2.5 text-muted">
                        {r.dueDate ? formatDate(r.dueDate) : "—"}
                      </td>
                      <td className="px-4 py-2.5">
                        <PaymentStatusPill state={r.paymentState} />
                      </td>
                      <td className="px-4 py-2.5">
                        <div
                          className="flex items-center justify-end gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <RowAction label="Details" onClick={() => setDetailsTarget(r)} />
                          <RowAction label="History" onClick={() => setDetailsTarget(r)} />
                          {canEdit && r.status === "ACTIVE" ? (
                            <>
                              <RowAction label="Edit" tone="default" onClick={() => setEditTarget(toEditTarget(r))} />
                              {isAdmin ? (
                                <RowAction
                                  label="Void"
                                  tone="brick"
                                  disabled={r.paidAmount > 0}
                                  title={
                                    r.paidAmount > 0
                                      ? "A charge with recorded payments cannot be voided; reverse its allocations via a refund first."
                                      : undefined
                                  }
                                  onClick={() => setVoidTarget(r)}
                                />
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Mobile card list, below lg. Mirrors the Dev-charges/Refunds
                pattern and surfaces every column the desktop table shows
                (BMR, Customer, Paid, Outstanding, Due date) plus the same
                Details/History/Edit/Void actions, so no financial detail is
                hidden on small screens. */}
            <ul className="divide-y divide-edge-soft lg:hidden">
              {rows.map((r) => (
                <li key={r.id} className="px-4 py-3 sm:px-5">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setDetailsTarget(r)}
                      aria-label={`View details for ${r.chargeTypeLabel}${r.bmrNumber != null ? `, BMR ${r.bmrNumber}` : ""}`}
                      className="min-w-0 text-left font-semibold leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {r.chargeTypeLabel}
                    </button>
                    <span className="mt-px shrink-0">
                      <PaymentStatusPill state={r.paymentState} />
                    </span>
                  </div>
                  {r.description ? (
                    <p className="mt-1 break-words text-[12.5px] text-muted">{r.description}</p>
                  ) : null}
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                    {showBmr ? (
                      <div className="min-w-0">
                        <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">BMR</dt>
                        <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                          <Link href={`/bmrs/${r.bmrId}`} className="text-foreground hover:underline">
                            BMR {r.bmrNumber ?? "—"}
                          </Link>
                        </dd>
                      </div>
                    ) : null}
                    {showBmr ? (
                      <div className="min-w-0">
                        <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Customer</dt>
                        <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                          {r.customerName ?? "—"}
                        </dd>
                      </div>
                    ) : null}
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Due date</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                        {r.dueDate ? formatDate(r.dueDate) : "—"}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Amount</dt>
                      <dd className="mt-0.5 text-[12.5px] font-medium tabular-nums text-foreground">
                        <Money value={r.amount} />
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Paid</dt>
                      <dd className="mt-0.5 text-[12.5px] tabular-nums">
                        <Money value={r.paidAmount} tone="positive" />
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Outstanding</dt>
                      <dd className="mt-0.5 text-[12.5px] font-medium tabular-nums">
                        <Money value={r.outstanding} tone={r.outstanding > 0 ? "brick" : "positive"} />
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-edge-soft pt-2.5">
                    <RowAction label="Details" onClick={() => setDetailsTarget(r)} />
                    <RowAction label="History" onClick={() => setDetailsTarget(r)} />
                    {canEdit && r.status === "ACTIVE" ? (
                      <>
                        <RowAction label="Edit" tone="default" onClick={() => setEditTarget(toEditTarget(r))} />
                        {isAdmin ? (
                          <RowAction
                            label="Void"
                            tone="brick"
                            disabled={r.paidAmount > 0}
                            title={
                              r.paidAmount > 0
                                ? "A charge with recorded payments cannot be voided; reverse its allocations via a refund first."
                                : undefined
                            }
                            onClick={() => setVoidTarget(r)}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
            {pagination ? (
              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                basePath={pagination.basePath}
              />
            ) : null}
          </>
        )}
      </div>
      <RegistrationChargeDetailsDialog
        charge={
          detailsTarget
            ? {
                id: detailsTarget.id,
                chargeTypeLabel: detailsTarget.chargeTypeLabel,
                description: detailsTarget.description,
                bmrNumber: detailsTarget.bmrNumber,
              }
            : null
        }
        onClose={() => setDetailsTarget(null)}
      />
      <RegistrationChargeEditSheet
        charge={editTarget}
        open={editTarget !== null}
        onClose={() => setEditTarget(null)}
      />
      <VoidChargeSheet
        charge={voidTarget}
        open={voidTarget !== null}
        onClose={() => setVoidTarget(null)}
      />
      {addSlot}
    </>
  );
}

function RowAction({
  label,
  onClick,
  disabled,
  title,
  tone = "muted",
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  tone?: "muted" | "default" | "brick";
}) {
  const toneCls =
    tone === "brick"
      ? "text-brick hover:bg-brick/10"
      : tone === "default"
        ? "text-foreground hover:bg-surface-muted"
        : "text-muted hover:bg-surface-muted hover:text-foreground";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`rounded px-2 py-1 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-40 ${toneCls}`}
    >
      {label}
    </button>
  );
}