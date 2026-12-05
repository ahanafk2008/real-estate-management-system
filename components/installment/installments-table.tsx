"use client";

import Link from "next/link";
import { useState } from "react";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { InstallmentDetailsDialog } from "@/components/installment/installment-details-dialog";
import { useMessages } from "@/components/i18n/locale-provider";
import { fmt } from "@/lib/i18n/catalog";
import { cn } from "@/utils/format";
import { Icon } from "@/components/layout/icons";

export interface InstallmentTableRowData {
  id: string;
  installmentNo: number;
  status: string;
  amount: number;
  paidAmount: number;
  outstanding: number;
  paymentState: "CANCELLED" | "PAID" | "UNPAID";
  bmrId: string;
  bmrNumber: string | null;
  customerName: string | null;
}

function PaymentStatusPill({ state, label }: { state: InstallmentTableRowData["paymentState"]; label?: string }) {
  if (state === "CANCELLED") return <StatusPill status="CANCELLED" label={label} />;
  if (state === "PAID") return <StatusPill status="PAID" label={label} />;
  return <StatusPill status="UNPAID" label={label} />;
}

// Column keys are stable sort identifiers; labels resolve from the locale
// catalog at render time (never translated identifiers themselves).
const SORTABLE_COLUMN_KEYS = [
  { key: "installment_no", align: undefined },
  { key: "bmr_number", align: undefined },
  { key: "customer_name", align: undefined },
  { key: "amount", align: "right" as const },
  { key: "paid_amount", align: "right" as const },
  { key: "outstanding", align: "right" as const },
  { key: "status", align: undefined },
  { key: "payment_state", align: undefined },
] as const;

function sortableColumnLabel(
  key: string,
  columns: {
    no: string; bmr: string; customer: string; amount: string; paid: string;
    outstanding: string; status: string; paymentState: string;
  }
): string {
  switch (key) {
    case "installment_no": return columns.no;
    case "bmr_number": return columns.bmr;
    case "customer_name": return columns.customer;
    case "amount": return columns.amount;
    case "paid_amount": return columns.paid;
    case "outstanding": return columns.outstanding;
    case "status": return columns.status;
    case "payment_state": return columns.paymentState;
    default: return key;
  }
}

function SortableHeader({
  sortKey,
  label,
  currentSort,
  currentDir,
  basePath,
  align,
}: {
  sortKey: string;
  label: string;
  currentSort: string;
  currentDir: "asc" | "desc";
  basePath: string;
  align?: "left" | "right";
}) {
  const isActive = currentSort === sortKey;
  const nextDir = isActive && currentDir === "asc" ? "desc" : "asc";
  const params = new URLSearchParams();
  params.set("sort", sortKey);
  params.set("sortDir", nextDir);
  const href = `${basePath}${basePath.includes("?") ? "&" : "?"}${params.toString()}`;

  return (
    <th
      scope="col"
      className={cn(
        "px-5 py-2.5 text-[11px] font-medium uppercase tracking-[0.6px] text-muted",
        "cursor-pointer select-none hover:text-foreground",
      )}
    >
      <a
        href={href}
        className={cn(
          "flex items-center gap-1",
          align === "right" && "justify-end"
        )}
      >
        {label}
        {isActive && (
          <Icon
            name={currentDir === "asc" ? "chevron-up" : "chevron-down"}
            className="h-3.5 w-3.5 text-accent"
            aria-hidden="true"
          />
        )}
      </a>
    </th>
  );
}

export function InstallmentsTable({
  rows,
  pagination,
  sort = "",
  sortDir = "asc",
  basePath,
}: {
  rows: InstallmentTableRowData[];
  pagination: { page: number; pageSize: number; total: number; basePath: string };
  sort?: string;
  sortDir?: "asc" | "desc";
  basePath: string;
}) {
  const [selected, setSelected] = useState<InstallmentTableRowData | null>(null);
  const messages = useMessages();
  const im = messages.installments;

  return (
    <>
      <div className="overflow-hidden rounded-[10px] border border-edge bg-surface">
        {/* Desktop table, lg+ only. Mobile users get the card list below so
            that every financial column (Customer, Paid, Outstanding) stays
            visible instead of being hidden by responsive classes while the
            header cells remained visible and misaligned the row data. */}
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full text-sm min-w-[1050px]">
            <thead>
              <tr className="border-b border-edge bg-surface-muted">
                {SORTABLE_COLUMN_KEYS.map((col) => (
                  <SortableHeader
                    key={col.key}
                    sortKey={col.key}
                    label={sortableColumnLabel(col.key, im.columns)}
                    currentSort={sort}
                    currentDir={sortDir}
                    basePath={basePath}
                    align={col.align}
                  />
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {rows.map((r) => {
                const cancelled = r.paymentState === "CANCELLED";
                return (
                  <tr
                    key={r.id}
                    className={cn(
                      "transition-colors hover:bg-surface-muted",
                      cancelled && "text-muted"
                    )}
                  >
                    <td className="px-5 py-2.5 min-w-[100px]">
                      <button
                        type="button"
                        onClick={() => setSelected(r)}
                        aria-label={fmt(im.installmentNo, { n: r.installmentNo })}
                        className={cn(
                          "-my-2.5 rounded-sm py-2.5 text-left font-mono text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                          cancelled ? "text-muted" : "text-foreground"
                        )}
                      >
                        #{r.installmentNo}
                      </button>
                    </td>
                    <td className="px-5 py-2.5 min-w-[120px]">
                      <Link
                        href={`/bmrs/${r.bmrId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-foreground underline-offset-2 hover:underline"
                      >
                        BMR {r.bmrNumber ?? "—"}
                      </Link>
                    </td>
                    <td className={cn("px-5 py-2.5 min-w-[160px]", cancelled ? "text-muted" : "text-foreground")}>
                      {r.customerName ?? "—"}
                    </td>
                    <td className="px-5 py-2.5 text-right min-w-[110px]">
                      <Money value={r.amount} tone={cancelled ? "muted" : "default"} className={cancelled ? undefined : "font-medium"} />
                    </td>
                    <td className="px-5 py-2.5 text-right tabular-nums min-w-[100px]">
                      <Money value={r.paidAmount} tone={cancelled ? "muted" : r.paidAmount > 0 ? "positive" : "muted"} />
                    </td>
                    <td className="px-5 py-2.5 text-right tabular-nums min-w-[120px]">
                      <Money
                        value={r.outstanding}
                        tone={cancelled ? "muted" : r.outstanding > 0 ? "brick" : "positive"}
                      />
                    </td>
                    <td className="px-5 py-2.5 min-w-[100px]">
                      <StatusPill status={r.status} label={messages.status[r.status]} withDot={false} className="text-[10px] px-2 py-0.5" />
                    </td>
                    <td className="px-5 py-2.5 min-w-[140px]">
                      <PaymentStatusPill state={r.paymentState} label={messages.status[r.paymentState]} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {/* Mobile card list, below lg. Mirrors the Dev-charges/Payments pattern
            and surfaces every column the desktop table shows, so no financial
            detail is hidden on small screens. Uses the same server-derived row
            data and Money/StatusPill components as the desktop table. */}
        <ul className="divide-y divide-edge-soft lg:hidden">
          {rows.map((r) => {
            const cancelled = r.paymentState === "CANCELLED";
            return (
              <li key={r.id} className="px-4 py-3 sm:px-5">
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setSelected(r)}
                    aria-label={fmt(im.installmentNo, { n: r.installmentNo })}
                    className={cn(
                      "inline-flex min-h-[44px] min-w-11 shrink-0 items-center rounded-sm text-left font-mono text-[13px] font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                      cancelled ? "text-muted" : "text-foreground"
                    )}
                  >
                    #{r.installmentNo}
                  </button>
                  <span className="mt-px flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    <StatusPill status={r.status} label={messages.status[r.status]} withDot={false} className="text-[10px] px-2 py-0.5" />
                    <PaymentStatusPill state={r.paymentState} label={messages.status[r.paymentState]} />
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                  <div className="min-w-0">
                    <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{im.columns.bmr}</dt>
                    <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                      <Link href={`/bmrs/${r.bmrId}`} className="inline-flex min-h-[44px] items-center text-foreground hover:underline">
                        BMR {r.bmrNumber ?? "—"}
                      </Link>
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{im.columns.customer}</dt>
                    <dd className={cn("mt-0.5 break-words text-[12.5px]", cancelled ? "text-muted" : "text-foreground")}>
                      {r.customerName ?? "—"}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{im.columns.amount}</dt>
                    <dd className="mt-0.5 text-[12.5px]">
                      <Money value={r.amount} tone={cancelled ? "muted" : "default"} className={cancelled ? undefined : "font-medium"} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{im.columns.paid}</dt>
                    <dd className="mt-0.5 text-[12.5px]">
                      <Money value={r.paidAmount} tone={cancelled ? "muted" : r.paidAmount > 0 ? "positive" : "muted"} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{im.columns.outstanding}</dt>
                    <dd className="mt-0.5 text-[12.5px]">
                      <Money value={r.outstanding} tone={cancelled ? "muted" : r.outstanding > 0 ? "brick" : "positive"} />
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-edge-soft pt-2.5">
                  <button
                    type="button"
                    onClick={() => setSelected(r)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium leading-none text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent btn-transition"
                  >
                    Details
                    <Icon name="arrow" className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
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
