"use client";

import Link from "next/link";
import { useState } from "react";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { formatDate } from "@/utils/format";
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
  bmrNumber: number | null;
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
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th scope="col" className="px-4 py-2.5">Charge</th>
                <th scope="col" className="px-4 py-2.5">BMR</th>
                <th scope="col" className="px-4 py-2.5 max-lg:hidden">Customer</th>
                <th scope="col" className="px-4 py-2.5 text-right">Amount</th>
                <th scope="col" className="px-4 py-2.5 text-right max-md:hidden">Paid</th>
                <th scope="col" className="px-4 py-2.5 text-right max-md:hidden">Outstanding</th>
                <th scope="col" className="px-4 py-2.5 max-sm:hidden">Date</th>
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
                  <td className="px-4 py-2.5 text-muted max-lg:hidden">
                    {r.customerName ?? "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right font-medium tabular-nums text-foreground">
                    <Money value={r.amount} />
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums max-md:hidden">
                    <Money value={r.paidAmount} />
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums max-md:hidden">
                    <Money value={r.outstanding} tone={r.outstanding > 0 ? "brick" : "positive"} />
                  </td>
                  <td className="px-4 py-2.5 text-muted max-sm:hidden">{formatDate(r.createdAt)}</td>
                  <td className="px-4 py-2.5">
                    <PaymentStatusPill state={r.paymentState} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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