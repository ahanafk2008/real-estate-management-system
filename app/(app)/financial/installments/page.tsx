import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import {
  listInstallments,
  searchInstallments,
  type InstallmentRow,
} from "@/lib/repositories/installment.repository";
import { getBmrsByIds, type BmrRow } from "@/lib/repositories/bmr.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { installmentPaymentState } from "@/lib/installments/display";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/feedback";
import {
  InstallmentsTable,
  type InstallmentTableRowData,
} from "@/components/installment/installments-table";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 30;

export default async function InstallmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string; q?: string }>;
}) {
  await requireStaff();
  const { page, status, q } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: InstallmentRow["status"] | undefined =
    status === "ACTIVE" || status === "CANCELLED" ? status : undefined;
  const query = q?.trim() ?? "";

  const opts = { page: pageNum, pageSize: PAGE_SIZE, status: statusFilter };
  const result = query ? await searchInstallments(query, opts) : await listInstallments(opts);

  const bmrs = await getBmrsByIds([...new Set(result.rows.map((r) => r.bmr_id))]);
  const bmrMap = new Map<string, BmrRow>(bmrs.map((b) => [b.id, b]));
  const customers = await getCustomersByIds([...new Set(bmrs.map((b) => b.customer_id))]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  // Deterministic display order within the page: installment number, then BMR
  // number (the repository already paginates on a stable installment_no → bmr_id
  // database order; PostgREST cannot order by the joined bmr_number).
  const rows = [...result.rows].sort(
    (a, b) =>
      a.installment_no - b.installment_no ||
      (bmrMap.get(a.bmr_id)?.bmr_number ?? Number.MAX_SAFE_INTEGER) -
        (bmrMap.get(b.bmr_id)?.bmr_number ?? Number.MAX_SAFE_INTEGER)
  );

  // Derive all display values on the server from the authoritative
  // ledger-maintained columns; the client table only renders them.
  const tableRows: InstallmentTableRowData[] = rows.map((r) => {
    const bmr = bmrMap.get(r.bmr_id);
    return {
      id: r.id,
      installmentNo: r.installment_no,
      status: r.status,
      amount: r.amount,
      paidAmount: r.paid_amount,
      outstanding: r.amount - r.paid_amount,
      paymentState: installmentPaymentState(r),
      bmrId: r.bmr_id,
      bmrNumber: bmr?.bmr_number ?? null,
      customerName: bmr ? (customerMap.get(bmr.customer_id)?.full_name ?? null) : null,
    };
  });

  const withParams = (statusValue: string) =>
    `/financial/installments?q=${encodeURIComponent(query)}&status=${statusValue}`;

  const emptyState =
    query && rows.length === 0 ? (
      <EmptyState
        title="No matching installments"
        description={`No installments found for “${query}”. Try a BMR number or customer name.`}
        action={
          <Link
            href={statusFilter ? `/financial/installments?status=${statusFilter}` : "/financial/installments"}
            className="text-[13px] font-medium text-accent hover:underline"
          >
            Clear search
          </Link>
        }
      />
    ) : rows.length === 0 ? (
      <EmptyState
        title={statusFilter ? `No ${statusFilter === "CANCELLED" ? "cancelled" : "active"} installments` : "No installments"}
        description={statusFilter ? "No installments match this filter yet." : "Installments appear here once a BMR is created."}
      />
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader title="Installments" subtitle={`${result.total} installment${result.total === 1 ? "" : "s"}`} />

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
        <InstallmentsTable
          rows={tableRows}
          pagination={{ page: pageNum, pageSize: PAGE_SIZE, total: result.total, basePath: withParams(statusFilter ?? "") }}
        />
      )}
    </div>
  );
}