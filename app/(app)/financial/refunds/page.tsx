import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listRefunds } from "@/lib/repositories/refund.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Money } from "@/components/ui/money";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { formatDate, titleCase } from "@/utils/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function RefundsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string }>;
}) {
  await requireStaff();
  const { page, status } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter = status === "ACTIVE" || status === "CANCELLED" ? status : undefined;

  const result = await listRefunds({
    page: pageNum,
    pageSize: PAGE_SIZE,
    ...(statusFilter ? { status: statusFilter } : {}),
  });
  const base = `/financial/refunds?status=${statusFilter ?? ""}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Refunds"
        subtitle={`${result.total} refund${result.total === 1 ? "" : "s"}`}
        backHref="/financial/payments"
        actions={
          <Link href="/financial/refunds/new">
            <span className="text-sm font-medium text-foreground underline underline-offset-4 hover:text-muted">
              New refund
            </span>
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar placeholder="Receipt or BMR number" />
        <div className="flex gap-1 rounded-md border border-edge p-0.5">
          {[
            { label: "All", value: "" },
            { label: "Active", value: "ACTIVE" },
            { label: "Cancelled", value: "CANCELLED" },
          ].map((f) => (
            <Link
              key={f.value}
              href={`/financial/refunds?status=${f.value}`}
              className={
                "rounded px-3 py-1 text-xs font-medium transition-colors " +
                ((statusFilter ?? "") === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
              }
            >
              {f.label}
            </Link>
          ))}
        </div>
      </div>

      {result.rows.length === 0 ? (
        <EmptyState title="No refunds" />
      ) : (
        <div className="overflow-hidden rounded-lg border border-edge bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-2.5">Refund</th>
                  <th className="px-4 py-2.5">Payment</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5 max-md:hidden">Method</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-muted">
                    <td className="px-4 py-2.5">
                      <Link href={`/financial/refunds/${r.id}`} className="font-semibold text-foreground hover:underline">
                        {formatDate(r.refund_date)}
                      </Link>
                      <p className="max-w-[220px] truncate text-xs text-muted">{r.reason}</p>
                    </td>
                    <td className="px-4 py-2.5 text-muted">
                      <Link href={`/financial/payments/${r.payment_id}`} className="text-foreground hover:underline">
                        {r.payment_id.slice(0, 8)}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 text-right font-medium tabular-nums text-danger">
                      <Money value={r.amount} />
                    </td>
                    <td className="px-4 py-2.5 text-muted max-md:hidden">{titleCase(r.method)}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
        </div>
      )}
    </div>
  );
}