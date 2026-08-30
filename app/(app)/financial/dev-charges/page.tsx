import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import {
  listDevCharges,
  searchDevCharges,
  type DevChargeRow,
} from "@/lib/repositories/devCharge.repository";
import { getBmrsByIds, type BmrRow } from "@/lib/repositories/bmr.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { devChargePaymentState } from "@/lib/devcharges/display";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/feedback";
import {
  DevChargesTable,
  type DevChargeTableRowData,
} from "@/components/dev-charge/dev-charges-table";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 30;

export default async function DevChargesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string; q?: string }>;
}) {
  await requireStaff();
  const { page, status, q } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: DevChargeRow["status"] | undefined =
    status === "ACTIVE" || status === "CANCELLED" ? status : undefined;
  const query = q?.trim() ?? "";

  const opts = { page: pageNum, pageSize: PAGE_SIZE, status: statusFilter };
  const result = query ? await searchDevCharges(query, opts) : await listDevCharges(opts);

  const bmrs = await getBmrsByIds([...new Set(result.rows.map((r) => r.bmr_id))]);
  const bmrMap = new Map<string, BmrRow>(bmrs.map((b) => [b.id, b]));
  const customers = await getCustomersByIds([...new Set(bmrs.map((b) => b.customer_id))]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  // Derive all display values on the server from the authoritative
  // ledger-maintained columns; the client table only renders them.
  const tableRows: DevChargeTableRowData[] = result.rows.map((r) => {
    const bmr = bmrMap.get(r.bmr_id);
    return {
      id: r.id,
      label: r.label,
      status: r.status,
      amount: r.amount_due,
      paidAmount: r.paid_amount,
      outstanding: r.amount_due - r.paid_amount,
      paymentState: devChargePaymentState(r),
      bmrId: r.bmr_id,
      bmrNumber: bmr?.bmr_number ?? null,
      customerName: bmr ? (customerMap.get(bmr.customer_id)?.full_name ?? null) : null,
      createdAt: r.created_at,
    };
  });

  const withParams = (statusValue: string) =>
    `/financial/dev-charges?q=${encodeURIComponent(query)}&status=${statusValue}`;

  const emptyState =
    query && result.rows.length === 0 ? (
      <EmptyState
        title="No matching development charges"
        description={`No development charges found for “${query}”. Try a BMR number or customer name.`}
        action={
          <Link
            href={statusFilter ? `/financial/dev-charges?status=${statusFilter}` : "/financial/dev-charges"}
            className="text-[13px] font-medium text-accent hover:underline"
          >
            Clear search
          </Link>
        }
      />
    ) : result.rows.length === 0 ? (
      <EmptyState
        title={statusFilter ? `No ${statusFilter === "CANCELLED" ? "cancelled" : "active"} development charges` : "No development charges"}
        description={statusFilter ? "No development charges match this filter yet." : "Development charges appear here once one is added to a BMR."}
      />
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader title="Development Charges" subtitle={`${result.total} charge${result.total === 1 ? "" : "s"}`} />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={query} placeholder="BMR number or customer…" hiddenFields={{ status: statusFilter }} />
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
                "rounded px-3 py-1 text-xs font-medium filter-chip " +
                ((statusFilter ?? "") === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
              }
            >
              {f.label}
            </Link>
          ))}
        </div>
      </div>

      {emptyState ?? (
        <DevChargesTable
          rows={tableRows}
          pagination={{ page: pageNum, pageSize: PAGE_SIZE, total: result.total, basePath: withParams(statusFilter ?? "") }}
        />
      )}
    </div>
  );
}