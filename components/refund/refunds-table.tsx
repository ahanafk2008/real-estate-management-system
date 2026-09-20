"use client";

import Link from "next/link";
import { useState } from "react";
import { Money } from "@/components/ui/money";
import { StatusPill, MethodTag } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { RefundDetailsDialog, type RefundDialogTarget } from "@/components/refund/refund-details-dialog";
import { formatDate } from "@/utils/format";
import { Icon } from "@/components/layout/icons";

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
        {/* Desktop table, lg+ only. Mobile users get the card list below so
            that every financial column (BMR, Customer, Method) stays visible
            instead of being hidden by responsive classes. */}
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                <th scope="col" className="px-4 py-2.5">Refund</th>
                <th scope="col" className="px-4 py-2.5">BMR</th>
                <th scope="col" className="px-4 py-2.5">Customer</th>
                <th scope="col" className="px-4 py-2.5 text-right">Amount</th>
                <th scope="col" className="px-4 py-2.5">Method</th>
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
                  <td className="px-4 py-2.5">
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
                  <td className="px-4 py-2.5 text-muted">{r.customerName ?? "—"}</td>
                  <td className="px-4 py-2.5 text-right font-medium tabular-nums text-danger">
                    <Money value={r.amount} />
                  </td>
                  <td className="px-4 py-2.5">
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
        {/* Mobile card list, below lg. Mirrors the Payments/Dev-charges pattern
            and surfaces every column the desktop table shows (BMR, Customer,
            Method, full reason), so no financial detail is hidden on small
            screens. Uses the same server-derived row data and Money/StatusPill/
            MethodTag components as the desktop table. */}
        <ul className="divide-y divide-edge-soft lg:hidden">
          {rows.map((r) => (
            <li key={r.id} className="px-4 py-3 sm:px-5">
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setSelected(r)}
                  aria-label={`View details for refund of ${r.amount} on ${r.refundDate}`}
                  className="min-w-0 text-left font-semibold leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {formatDate(r.refundDate)}
                </button>
                <span className="mt-px shrink-0">
                  <StatusPill status={r.status} />
                </span>
              </div>
              {r.reason ? <p className="mt-1 break-words text-[12.5px] text-muted">{r.reason}</p> : null}
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">BMR</dt>
                  <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                    {r.bmrId ? (
                      <Link href={`/bmrs/${r.bmrId}`} className="text-foreground hover:underline">
                        BMR {r.bmrNumber ?? "—"}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Customer</dt>
                  <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                    {r.customerName ?? "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Amount</dt>
                  <dd className="mt-0.5 text-[12.5px]">
                    <Money value={r.amount} className="font-medium" />
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Method</dt>
                  <dd className="mt-0.5">
                    <MethodTag method={r.method} />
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
      <RefundDetailsDialog refund={selected} onClose={() => setSelected(null)} />
    </>
  );
}
