"use client";

import Link from "next/link";
import { useState } from "react";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { formatDate } from "@/utils/format";
import { Icon } from "@/components/layout/icons";
import { DevChargeDetailsDialog } from "@/components/dev-charge/dev-charge-details-dialog";

export interface DevChargeTableRowData {
  id: string;
  label: string | null;
  status: string;
  amount: number;
  paidAmount: number;
  outstanding: number;
  paymentState: "CANCELLED" | "PAID" | "PARTIALLY_PAID" | "UNPAID";
  bmrId: string;
  bmrNumber: string | null;
  customerName: string | null;
  createdAt: string;
}

function PaymentStatusPill({ state }: { state: DevChargeTableRowData["paymentState"] }) {
  if (state === "CANCELLED") return <StatusPill status="CANCELLED" />;
  if (state === "PAID") return <StatusPill status="PAID" />;
  if (state === "PARTIALLY_PAID") return <StatusPill label="Partially paid" tone="pending" />;
  return <StatusPill status="UNPAID" />;
}

export function DevChargesTable({
  rows,
  pagination,
}: {
  rows: DevChargeTableRowData[];
  pagination: { page: number; pageSize: number; total: number; basePath: string };
}) {
  const [selected, setSelected] = useState<DevChargeTableRowData | null>(null);

  return (
    <>
      <div className="overflow-hidden rounded-lg border border-edge bg-surface">
        {/* Desktop table, lg+ only. Mobile users get the card list below so
            that every financial column (Customer, Paid, Outstanding) stays
            visible instead of being hidden by responsive classes. */}
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th scope="col" className="px-4 py-2.5">Charge</th>
                <th scope="col" className="px-4 py-2.5">BMR</th>
                <th scope="col" className="px-4 py-2.5">Customer</th>
                <th scope="col" className="px-4 py-2.5 text-right">Amount</th>
                <th scope="col" className="px-4 py-2.5 text-right">Paid</th>
                <th scope="col" className="px-4 py-2.5 text-right">Outstanding</th>
                <th scope="col" className="px-4 py-2.5">Date</th>
                <th scope="col" className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {rows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setSelected(r)}
                  className="cursor-pointer transition-colors hover:bg-surface-muted"
                >
                  <td className="px-4 py-2.5 font-semibold text-foreground">
                    <button
                      type="button"
                      onClick={() => setSelected(r)}
                      aria-label={`View details for ${r.label ?? "development charge"}${r.bmrNumber != null ? `, BMR ${r.bmrNumber}` : ""}`}
                      className="-my-2.5 max-w-full truncate rounded-sm py-2.5 text-left font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {r.label ?? "Development charge"}
                    </button>
                  </td>
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/bmrs/${r.bmrId}`}
                      onClick={(e) => e.stopPropagation()}
                      className="text-foreground hover:underline"
                    >
                      BMR {r.bmrNumber ?? "—"}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-muted">
                    {r.customerName ?? "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right font-medium tabular-nums text-foreground">
                    <Money value={r.amount} />
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    <Money value={r.paidAmount} />
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    <Money value={r.outstanding} tone={r.outstanding > 0 ? "brick" : "positive"} />
                  </td>
                  <td className="px-4 py-2.5 text-muted">{formatDate(r.createdAt)}</td>
                  <td className="px-4 py-2.5">
                    <PaymentStatusPill state={r.paymentState} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Mobile card list, below lg. Mirrors the Payments/BMRs pattern and
            surfaces every column the desktop table shows, so no financial
            detail is hidden on small screens. */}
        <ul className="divide-y divide-edge-soft lg:hidden">
          {rows.map((r) => (
            <li key={r.id} className="px-4 py-3 sm:px-5">
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setSelected(r)}
                  aria-label={`View details for ${r.label ?? "development charge"}${r.bmrNumber != null ? `, BMR ${r.bmrNumber}` : ""}`}
                  className="min-w-0 text-left font-semibold leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {r.label ?? "Development charge"}
                </button>
                <span className="mt-px shrink-0">
                  <PaymentStatusPill state={r.paymentState} />
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">BMR</dt>
                  <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                    <Link href={`/bmrs/${r.bmrId}`} className="text-foreground hover:underline">
                      BMR {r.bmrNumber ?? "—"}
                    </Link>
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Customer</dt>
                  <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                    {r.customerName ?? "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Date</dt>
                  <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                    {formatDate(r.createdAt)}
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
                  <dd className="mt-0.5 text-[12.5px] tabular-nums text-foreground">
                    <Money value={r.paidAmount} />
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
                <button
                  type="button"
                  onClick={() => setSelected(r)}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium leading-none text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent btn-transition"
                >
                  Details
                  <Icon name="arrow" className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          basePath={pagination.basePath}
        />
      </div>
      <DevChargeDetailsDialog
        charge={selected ? { id: selected.id, label: selected.label, bmrNumber: selected.bmrNumber } : null}
        onClose={() => setSelected(null)}
      />
    </>
  );
}