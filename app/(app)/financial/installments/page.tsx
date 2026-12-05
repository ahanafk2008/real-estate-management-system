import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import {
  listInstallments,
  searchInstallments,
  type InstallmentRow,
  type InstallmentListRow,
} from "@/lib/repositories/installment.repository";
import { PageHeader, SearchBar, FilterBar } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/feedback";
import { cn } from "@/utils/format";
import {
  InstallmentsTable,
  type InstallmentTableRowData,
} from "@/components/installment/installments-table";

import { getMessages } from "@/lib/i18n/server";
import { fmt } from "@/lib/i18n/catalog";

// Extended row type with new view columns (generated types not yet updated).
// It also narrows the columns the installments table declares NOT NULL — id
// (primary key), bmr_id, installment_no, amount, status, paid_amount
// (supabase/migrations/00006_bmr_accounts.sql) — because the generated view
// Row marks every column nullable (it cannot prove view-column nullability)
// while InstallmentTableRowData requires these non-null. customer_id /
// bmr_number / customer_name stay nullable: they can genuinely be null.
type InstallmentViewRow = InstallmentListRow & {
  outstanding: number;
  payment_priority: number;
  bmr_number: string | null;
  customer_id: string | null;
  customer_name: string | null;
  id: string;
  bmr_id: string;
  installment_no: number;
  amount: number;
  paid_amount: number;
  status: "ACTIVE" | "CANCELLED";
};

export const dynamic = "force-dynamic";

const PAGE_SIZE = 30;

/** Compact count card for the summary strip (counts only — never financial sums). */
function SummaryCard({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "accent";
}) {
  return (
    <div className="rounded-[10px] border border-edge-soft bg-surface px-3.5 py-3">
      <p className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{label}</p>
      <p
        className={cn(
          "mt-1 font-mono text-[18px] font-medium tabular-nums",
          tone === "accent" ? "text-accent" : "text-foreground"
        )}
      >
        {value}
      </p>
    </div>
  );
}

export default async function InstallmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string; paymentState?: string; q?: string; sort?: string; sortDir?: string }>;
}) {
  await requireStaff();
  const { page, status, paymentState, q, sort, sortDir } = await searchParams;
  const { messages: m } = await getMessages();
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: InstallmentRow["status"] | undefined =
    status === "ACTIVE" || status === "CANCELLED" ? status : undefined;
  const paymentStateFilter: "PAID" | "UNPAID" | undefined =
    paymentState === "PAID" || paymentState === "UNPAID" ? paymentState : undefined;
  const query = q?.trim() ?? "";
  const sortValue = sort ?? "";
  const sortDirValue: "asc" | "desc" = sortDir === "desc" ? "desc" : "asc";

  // If lifecycle is CANCELLED, ignore paymentState filter (CANCELLED is lifecycle, not payment state)
  const effectivePaymentState = statusFilter === "CANCELLED" ? undefined : paymentStateFilter;

  const opts = { page: pageNum, pageSize: PAGE_SIZE, status: statusFilter, paymentState: effectivePaymentState, sort: sortValue, sortDir: sortDirValue };
  const fetchRows = () =>
    query ? searchInstallments(query, opts) : listInstallments(opts);

  // Summary counts must reflect the SAME filtered dataset as the table.
  // Fetch exact counts for each lifecycle status within the current filter scope
  // (search query, lifecycle status, and payment state).
  const fetchStatusCount = (status: InstallmentRow["status"]) => {
    const countOpts = { page: 1, pageSize: 1, status, paymentState: effectivePaymentState };
    return query ? searchInstallments(query, countOpts) : listInstallments(countOpts);
  };

  let activeCount: number;
  let cancelledCount: number;

  if (statusFilter === "ACTIVE") {
    // Only ACTIVE installments are in scope (paymentState further narrows)
    const activeResult = await fetchStatusCount("ACTIVE");
    activeCount = activeResult.total;
    cancelledCount = 0;
  } else if (statusFilter === "CANCELLED") {
    // Only CANCELLED installments are in scope (paymentState is ignored for CANCELLED)
    const cancelledResult = await fetchStatusCount("CANCELLED");
    activeCount = 0;
    cancelledCount = cancelledResult.total;
  } else {
    // No lifecycle filter: count both statuses within current paymentState/q scope
    const [activeResult, cancelledResult] = await Promise.all([
      fetchStatusCount("ACTIVE"),
      fetchStatusCount("CANCELLED"),
    ]);
    activeCount = activeResult.total;
    cancelledCount = cancelledResult.total;
  }

  const overallTotal = activeCount + cancelledCount;

  const result = await fetchRows();

  // Derive display values directly from the view — server already sorted.
  const rows = result.rows as InstallmentViewRow[];
  const tableRows: InstallmentTableRowData[] = rows.map((r) => ({
    id: r.id,
    installmentNo: r.installment_no,
    status: r.status,
    amount: r.amount,
    paidAmount: r.paid_amount,
    outstanding: r.outstanding,
    paymentState: r.payment_state as "CANCELLED" | "PAID" | "UNPAID",
    bmrId: r.bmr_id,
    bmrNumber: r.bmr_number ?? null,
    customerName: r.customer_name ?? null,
  }));

  const withParams = (statusValue: string, paymentStateValue?: string, sortValue?: string, sortDirValue?: string, keepQuery = true) => {
    const params = new URLSearchParams();
    if (keepQuery && query) params.set("q", query);
    if (statusValue) params.set("status", statusValue);
    if (paymentStateValue) params.set("paymentState", paymentStateValue);
    if (sortValue) params.set("sort", sortValue);
    if (sortDirValue) params.set("sortDir", sortDirValue);
    return `/financial/installments?${params.toString()}`;
  };

  // Base path without sort params for table column links
  const tableBasePath = withParams(statusFilter ?? "", paymentStateFilter);

  const emptyState =
    query && tableRows.length === 0 ? (
      <EmptyState
        title={m.installments.emptySearch}
        description={fmt(m.installments.emptySearchHint, { query })}
        action={
          <Link
            href={withParams(statusFilter ?? "", paymentStateFilter, sortValue, sortDirValue, false)}
            className="text-[13px] font-medium text-accent hover:underline"
          >
            {m.installments.clearSearch}
          </Link>
        }
      />
    ) : tableRows.length === 0 ? (
      <EmptyState
        title={
          statusFilter
            ? fmt(m.installments.emptyFiltered, {
                kind: statusFilter === "CANCELLED" ? m.installments.emptyKind.cancelled : m.installments.emptyKind.active,
              })
            : paymentStateFilter
            ? fmt(m.installments.emptyFiltered, {
                kind: paymentStateFilter === "PAID" ? m.installments.emptyKind.paid : m.installments.emptyKind.unpaid,
              })
            : m.installments.emptyPlain
        }
        description={
          statusFilter || paymentStateFilter
            ? m.installments.emptyFilteredHint
            : m.installments.emptyPlainHint
        }
      />
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={m.shell.eyebrows.financial}
        title={m.shell.titles.installments}
        subtitle={m.installments.subtitle}
      />

      {overallTotal > 0 ? (
        <div>
          <div className="grid max-w-xl grid-cols-3 gap-2">
            <SummaryCard label={m.installments.summary.total} value={overallTotal} />
            <SummaryCard label={m.installments.summary.active} value={activeCount} tone="accent" />
            <SummaryCard label={m.installments.summary.cancelled} value={cancelledCount} />
          </div>
          {query || statusFilter || paymentStateFilter ? (
            <p className="mt-1.5 text-[11px] text-subtle">
              {fmt(m.installments.countsNote, {
                status: statusFilter ? m.installments.countsNoteStatus : "",
                payment: paymentStateFilter ? m.installments.countsNotePayment : "",
              })}
            </p>
          ) : null}
        </div>
      ) : null}

      <FilterBar className="justify-between gap-x-4 gap-y-2">
        <SearchBar
          defaultValue={query}
          placeholder={m.installments.searchPlaceholder}
          hiddenFields={{
            status: statusFilter,
            paymentState: statusFilter === "CANCELLED" ? undefined : paymentStateFilter,
          }}
        />
        <div className="flex flex-wrap gap-2">
          <div className="flex gap-1 rounded-[7px] border border-edge p-0.5">
            {[
              { label: m.installments.filters.all, value: "" },
              { label: m.installments.filters.active, value: "ACTIVE" },
              { label: m.installments.filters.cancelled, value: "CANCELLED" },
            ].map((f) => (
              <Link
                key={f.value}
                href={withParams(f.value, paymentStateFilter, sortValue, sortDirValue)}
                aria-current={(statusFilter ?? "") === f.value ? "true" : undefined}
                className={
                  "inline-flex min-h-11 min-w-11 items-center justify-center rounded px-3 py-1 text-xs font-medium filter-chip sm:min-h-7 sm:min-w-0 sm:justify-start " +
                  ((statusFilter ?? "") === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
                }
              >
                {f.label}
              </Link>
            ))}
          </div>
          {statusFilter !== "CANCELLED" && (
            <div className="flex gap-1 rounded-[7px] border border-edge p-0.5">
              {[
                { label: m.installments.filters.all, value: "" },
                { label: m.installments.filters.paid, value: "PAID" },
                { label: m.installments.filters.unpaid, value: "UNPAID" },
              ].map((f) => (
                <Link
                  key={f.value}
                  href={withParams(statusFilter ?? "", f.value, sortValue, sortDirValue)}
                  aria-current={paymentStateFilter === f.value ? "true" : undefined}
                  className={
                    "inline-flex min-h-11 min-w-11 items-center justify-center rounded px-3 py-1 text-xs font-medium filter-chip sm:min-h-7 sm:min-w-0 sm:justify-start " +
                    (paymentStateFilter === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
                  }
                >
                  {f.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </FilterBar>

      {emptyState ?? (
        <InstallmentsTable
          rows={tableRows}
          pagination={{
            page: result.page,
            pageSize: PAGE_SIZE,
            total: result.total,
            basePath: withParams(statusFilter ?? "", paymentStateFilter, sortValue, sortDirValue),
          }}
          sort={sortValue}
          sortDir={sortDirValue}
          basePath={tableBasePath}
        />
      )}
    </div>
  );
}
