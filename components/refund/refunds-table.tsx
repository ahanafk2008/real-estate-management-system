"use client";

import Link from "next/link";
import { useState } from "react";
import { Money } from "@/components/ui/money";
import { StatusPill, MethodTag } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { RefundDetailsDialog, type RefundDialogTarget } from "@/components/refund/refund-details-dialog";
import { formatDate } from "@/utils/format";

export interface RefundsTableRowData {
  id: string;
  refundDate: string;
  reason: string;
  amount: number;
  method: string;
  status: "ACTIVE" | "CANCELLED";
  bmrId: string | null;
  bmrNumber: number | null;
  customerName: string | null;
}

export function RefundsTable({
  rows,
  pagination,
}: {
  rows: RefundsTableRowData[];
  pagination: { page: number; pageSize: number; total: number; basePath: string };
}) {
  const [selected, setSelected] = useState<RefundDialogTarget | null>(null);

  return (
    <>
      <div className="overflow-hidden rounded-lg border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th scope="col" className="px-4 py-2.5">Refund</th>
                <th scope="col" className="px-4 py-2.5 max-lg:hidden">BMR</th>
                <th scope="col" className="px-4 py-2.5 max-lg:hidden">Customer</th>
                <th scope="col" className="px-4 py-2.5 text-right">Amount</th>
                <th scope="col" className="px-4 py-2.5 max-md:hidden">Method</th>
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
                  <td className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => setSelected(r)}
                      aria-label={`View details for refund of ${r.amount} on ${r.refundDate}`}
                      className="-my-2.5 rounded-sm py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <span className="block font-semibold text-foreground">{formatDate(r.refundDate)}</span>
                      <span className="block max-w-[220px] truncate text-xs font-normal text-muted">{r.reason}</span>
                    </button>
                  </td>
                  <td className="px-4 py-2.5 max-lg:hidden">
                    {r.bmrId ? (
                      <Link
                        href={`/bmrs/${r.bmrId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="text-foreground hover:underline"
                      >
                        BMR {r.bmrNumber ?? "—"}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-muted max-lg:hidden">{r.customerName ?? "—"}</td>
                  <td className="px-4 py-2.5 text-right font-medium tabular-nums text-danger">
                    <Money value={r.amount} />
                  </td>
                  <td className="px-4 py-2.5 max-md:hidden">
                    <MethodTag method={r.method} />
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusPill status={r.status} />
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
      <RefundDetailsDialog refund={selected} onClose={() => setSelected(null)} />
    </>
  );
}
