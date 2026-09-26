import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listRefunds, searchRefunds, type RefundRow } from "@/lib/repositories/refund.repository";
import { getLedgersByIds } from "@/lib/repositories/ledger.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { RefundsTable, type RefundsTableRowData } from "@/components/refund/refunds-table";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function RefundsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string; q?: string }>;
}) {
  const { profile } = await requireStaff();
  const isAdmin = profile.role === "ADMIN";
  const { page, status, q } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: RefundRow["status"] | undefined =
    status === "ACTIVE" || status === "CANCELLED" ? status : undefined;
  const query = q?.trim() ?? "";

  const opts = { page: pageNum, pageSize: PAGE_SIZE, ...(statusFilter ? { status: statusFilter } : {}) };
  const result = query ? await searchRefunds(query, opts) : await listRefunds(opts);

  // Context joins in two batched queries (no per-row fetching).
  const bmrs = await getLedgersByIds([...new Set(result.rows.map((r) => r.bmr_id))]);
  const customers = await getCustomersByIds([
    ...new Set(bmrs.map((b) => b.customer_id).filter(Boolean) as string[]),
  ]);
  const bmrMap = new Map(bmrs.map((b) => [b.bmr_id, b]));
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  const withParams = (statusValue: string) =>
    `/financial/refunds?q=${encodeURIComponent(query)}&status=${statusValue}`;

  const rows: RefundsTableRowData[] = result.rows.map((r) => {
    const bmr = bmrMap.get(r.bmr_id);
    const customer = bmr?.customer_id ? customerMap.get(bmr.customer_id) : undefined;
    return {
      id: r.id,
      refundDate: r.refund_date,
      reason: r.reason,
      amount: r.amount,
      method: r.method,
      status: r.status,
      bmrId: bmr?.bmr_id ?? null,
      bmrNumber: bmr?.bmr_number ?? null,
      customerName: customer?.full_name ?? null,
    };
  });

  const emptyState =
    query && result.rows.length === 0 ? (
      <EmptyState
        title="No matching refunds"
        description={`No refunds found for “${query}”. Try a receipt or BMR number.`}
        action={
          <Link
            href={statusFilter ? `/financial/refunds?status=${statusFilter}` : "/financial/refunds"}
            className="text-[13px] font-medium text-accent hover:underline"
          >
            Clear search
          </Link>
        }
      />
    ) : result.rows.length === 0 ? (
      <EmptyState
        title={statusFilter ? `No ${statusFilter === "CANCELLED" ? "cancelled" : "active"} refunds` : "No refunds"}
        description={statusFilter ? "No refunds match this filter yet." : "Refunds appear here once a payment is refunded."}
      />
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Refunds"
        subtitle={`${result.total} refund${result.total === 1 ? "" : "s"}`}
        actions={
          isAdmin ? (
            <Link href="/financial/refunds/new">
              <Button size="sm">New Refund</Button>
            </Link>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={query} placeholder="Receipt or BMR number" hiddenFields={{ status: statusFilter }} />
        <div className="flex gap-1 rounded-md border border-edge p-0.5">
          {[
            { label: "All", value: "" },
            { label: "Active", value: "ACTIVE" },
            { label: "Cancelled", value: "CANCELLED" },
          ].map((f) => (
            <Link
              key={f.value}
              href={withParams(f.value)}
              className={
                "inline-flex min-h-7 items-center rounded px-3 py-1 text-xs font-medium filter-chip " +
                ((statusFilter ?? "") === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
              }
            >
              {f.label}
            </Link>
          ))}
        </div>
      </div>

      {emptyState ?? (
        <RefundsTable
          rows={rows}
          pagination={{ page: result.page, pageSize: PAGE_SIZE, total: result.total, basePath: withParams(statusFilter ?? "") }}
        />
      )}
    </div>
  );
}
