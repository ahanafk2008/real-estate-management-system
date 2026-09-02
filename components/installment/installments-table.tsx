"use client";

import Link from "next/link";
import { useState } from "react";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { InstallmentDetailsDialog } from "@/components/installment/installment-details-dialog";
import { cn } from "@/utils/format";

export interface InstallmentTableRowData {
  id: string;
  installmentNo: number;
  status: string;
  amount: number;
  paidAmount: number;
  outstanding: number;
  paymentState: "CANCELLED" | "PAID" | "PARTIALLY_PAID" | "UNPAID";
  bmrId: string;
  bmrNumber: number | null;
  customerName: string | null;
}

function PaymentStatusPill({ state }: { state: InstallmentTableRowData["paymentState"] }) {
  if (state === "CANCELLED") return <StatusPill status="CANCELLED" />;
  if (state === "PAID") return <StatusPill status="PAID" />;
  if (state === "PARTIALLY_PAID") return <StatusPill label="Partially paid" tone="pending" />;
  return <StatusPill status="UNPAID" />;
}

export function InstallmentsTable({
  rows,
  pagination,
}: {
  rows: InstallmentTableRowData[];
  pagination: { page: number; pageSize: number; total: number; basePath: string };
}) {
  const [selected, setSelected] = useState<InstallmentTableRowData | null>(null);

  return (
    <>
      <div className="overflow-hidden rounded-[10px] border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-[11px] font-medium uppercase tracking-[0.6px] text-muted">
                <th scope="col" className="px-4 py-2.5">Installment</th>
                <th scope="col" className="px-4 py-2.5">BMR</th>
                <th scope="col" className="px-4 py-2.5 max-lg:hidden">Customer</th>
                <th scope="col" className="px-4 py-2.5 text-right">Amount</th>
                <th scope="col" className="px-4 py-2.5 text-right max-md:hidden">Paid</th>
                <th scope="col" className="px-4 py-2.5 text-right max-md:hidden">Outstanding</th>
                <th scope="col" className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {rows.map((r) => {
                const cancelled = r.paymentState === "CANCELLED";
                return (
                  <tr
                    key={r.id}
                    onClick={() => setSelected(r)}
                    className={cn(
                      "cursor-pointer transition-colors hover:bg-surface-muted",
                      cancelled && "text-muted"
                    )}
                  >
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => setSelected(r)}
                        aria-label={`View details for installment #${r.installmentNo}${r.bmrNumber != null ? `, BMR ${r.bmrNumber}` : ""}`}
                        className={cn(
                          "-my-2.5 rounded-sm py-2.5 text-left font-mono text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                          cancelled ? "text-muted" : "text-foreground"
                        )}
                      >
                        #{r.installmentNo}
                      </button>
                    </td>
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/bmrs/${r.bmrId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-foreground underline-offset-2 hover:underline"
                      >
                        BMR {r.bmrNumber ?? "—"}
                      </Link>
                    </td>
                    <td className={cn("px-4 py-2.5 max-lg:hidden", cancelled ? "text-muted" : "text-foreground")}>
                      {r.customerName ?? "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Money value={r.amount} tone={cancelled ? "muted" : "default"} className={cancelled ? undefined : "font-medium"} />
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums max-md:hidden">
                      <Money value={r.paidAmount} tone={cancelled ? "muted" : r.paidAmount > 0 ? "positive" : "muted"} />
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums max-md:hidden">
                      <Money
                        value={r.outstanding}
                        tone={cancelled ? "muted" : r.outstanding > 0 ? "brick" : "positive"}
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <PaymentStatusPill state={r.paymentState} />
                    </td>
                  </tr>
                );
              })}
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
      <InstallmentDetailsDialog
        installment={selected ? { id: selected.id, installmentNo: selected.installmentNo, bmrNumber: selected.bmrNumber } : null}
        onClose={() => setSelected(null)}
      />
    </>
  );
}
