import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import {
  listDevCharges,
  searchDevCharges,
  type DevChargeListRow,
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

/**
 * View row with the schema-guaranteed columns narrowed to non-null.
 *
 * The generated view Row (lib/supabase/types.ts) marks EVERY column nullable
 * because the type generator cannot prove view-column nullability, but the
 * underlying development_charges table guarantees NOT NULL for exactly the
 * columns DevChargeTableRowData requires non-null — id (primary key), bmr_id,
 * status, amount_due, paid_amount and created_at
 * (supabase/migrations/00006_bmr_accounts.sql). `label` and the denormalized
 * BMR/customer columns stay nullable: they can genuinely be null.
 */
type DevChargeViewRow = DevChargeListRow & {
  id: string;
  bmr_id: string;
  status: "ACTIVE" | "CANCELLED";
  amount_due: number;
  paid_amount: number;
  created_at: string;
};

export default async function DevChargesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string; paymentState?: string; q?: string }>;
}) {
  await requireStaff();
  const { page, status, paymentState, q } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: DevChargeRow["status"] | undefined =
    status === "ACTIVE" || status === "CANCELLED" ? status : undefined;
  const paymentStateFilter: "PAID" | "PARTIALLY_PAID" | "UNPAID" | undefined =
    paymentState === "PAID" || paymentState === "PARTIALLY_PAID" || paymentState === "UNPAID"
      ? paymentState
      : undefined;
  const query = q?.trim() ?? "";

  // Lifecycle (ACTIVE/CANCELLED) and payment state are separate concepts:
  // CANCELLED is a lifecycle state, not a payment state, so the payment filter
  // is ignored (and hidden in the UI) while the lifecycle filter is CANCELLED.
  const effectivePaymentState = statusFilter === "CANCELLED" ? undefined : paymentStateFilter;

  const opts = { page: pageNum, pageSize: PAGE_SIZE, status: statusFilter, paymentState: effectivePaymentState };
  const result = query ? await searchDevCharges(query, opts) : await listDevCharges(opts);

  // Narrow the schema-guaranteed columns (see DevChargeViewRow) once, before
  // the batch lookups and the table mapping below.
  const rows = result.rows as DevChargeViewRow[];

  const bmrs = await getBmrsByIds([...new Set(rows.map((r) => r.bmr_id))]);
  const bmrMap = new Map<string, BmrRow>(bmrs.map((b) => [b.id, b]));
  const customers = await getCustomersByIds([...new Set(bmrs.map((b) => b.customer_id))]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  // Derive all display values on the server from the authoritative
  // ledger-maintained columns; the client table only renders them.
  const tableRows: DevChargeTableRowData[] = rows.map((r) => {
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

  // Filter links intentionally omit the `page` param so changing a filter
  // resets to page 1, while preserving the search query and the other filter.
  const withParams = (statusValue: string, paymentStateValue?: string) => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (statusValue) params.set("status", statusValue);
    if (paymentStateValue) params.set("paymentState", paymentStateValue);
    return `/financial/dev-charges?${params.toString()}`;
  };

  const emptyState =
    query && result.rows.length === 0 ? (
      <EmptyState
        title="No matching development charges"
        description={`No development charges found for “${query}”. Try a BMR number or customer name.`}
        action={
          <Link
            href={withParams(statusFilter ?? "", paymentStateFilter)}
            className="text-[13px] font-medium text-accent hover:underline"
          >
            Clear search
          </Link>
        }
      />
    ) : result.rows.length === 0 ? (
      <EmptyState
        title={
          statusFilter
            ? `No ${statusFilter === "CANCELLED" ? "cancelled" : "active"} development charges`
            : paymentStateFilter
            ? `No ${paymentStateFilter.toLowerCase().replace("_", " ")} development charges`
            : "No development charges"
        }
        description={
          statusFilter || paymentStateFilter
            ? "No development charges match this filter yet."
            : "Development charges appear here once one is added to a BMR."
        }
      />
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader title="Development Charges" subtitle={`${result.total} charge${result.total === 1 ? "" : "s"}`} />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar
          defaultValue={query}
          placeholder="BMR number or customer…"
          hiddenFields={{
            status: statusFilter,
            paymentState: statusFilter === "CANCELLED" ? undefined : paymentStateFilter,
          }}
        />
        <div className="flex flex-wrap gap-2">
          <div className="flex gap-1 rounded-md border border-edge p-0.5">
            {[
              { label: "All", value: "" },
              { label: "Active", value: "ACTIVE" },
              { label: "Cancelled", value: "CANCELLED" },
            ].map((f) => (
              <Link
                key={f.value}
                href={withParams(f.value, paymentStateFilter)}
                className={
                  "inline-flex min-h-7 items-center rounded px-3 py-1 text-xs font-medium filter-chip " +
                  ((statusFilter ?? "") === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
                }
              >
                {f.label}
              </Link>
            ))}
          </div>
          {/* Payment filter group — three non-cancelled payment states. Hidden
              while the lifecycle filter is CANCELLED: CANCELLED is a lifecycle
              state, not a payment state, so a payment filter would contradict it. */}
          {statusFilter !== "CANCELLED" && (
            <div className="flex gap-1 rounded-md border border-edge p-0.5">
              {[
                { label: "All", value: "" },
                { label: "Paid", value: "PAID" },
                { label: "Partially paid", value: "PARTIALLY_PAID" },
                { label: "Unpaid", value: "UNPAID" },
              ].map((f) => (
                <Link
                  key={f.value}
                  href={withParams(statusFilter ?? "", f.value)}
                  className={
                    "inline-flex min-h-7 items-center rounded px-3 py-1 text-xs font-medium filter-chip " +
                    ((paymentStateFilter ?? "") === f.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
                  }
                >
                  {f.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {emptyState ?? (
        <DevChargesTable
          rows={tableRows}
          pagination={{ page: result.page, pageSize: PAGE_SIZE, total: result.total, basePath: withParams(statusFilter ?? "", paymentStateFilter) }}
        />
      )}
    </div>
  );
}