import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listCompletedBmrIds, searchCompletedBmrIds } from "@/lib/repositories/bmr.repository";
import { getSettlementPaymentIds, listCancelledSettlements, type CancelledSettlementRow } from "@/lib/repositories/settlement.repository";
import { getLedgersByIds } from "@/lib/repositories/ledger.repository";
import { getCustomersByIds, type CustomerWithPhones } from "@/lib/repositories/customer.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { StatusPill } from "@/components/ui/status-pill";
import { SettlementStatusFilter } from "./status-filter";
import { formatDate } from "@/utils/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

type SettlementFilter = "active" | "cancelled";

interface ActiveSettlementRow {
  bmrId: string;
  bmrNumber: number;
  customerId: string | null;
  settlementPaymentId: string;
  ledger: {
    total_paid: number;
    total_payable: number;
  };
}

export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; q?: string; status?: string }>;
}) {
  const { profile } = await requireStaff();
  const isAdmin = profile.role === "ADMIN";
  const { page, q, status } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const query = q?.trim() ?? "";
  const filter = (status === "cancelled" ? "cancelled" : "active") as SettlementFilter;

  const opts = { page: pageNum, pageSize: PAGE_SIZE };

  let activeRows: ActiveSettlementRow[] = [];
  let cancelledRows: CancelledSettlementRow[] = [];
  // customer_id -> customer, resolved once for whichever list is rendered.
  let customerMap = new Map<string, CustomerWithPhones>();
  let total = 0;
  let subtitle = "";

  if (filter === "cancelled") {
    const result = await listCancelledSettlements(opts);
    cancelledRows = result.rows;
    total = result.total;
    const customers = await getCustomersByIds([
      ...new Set(cancelledRows.map((r) => r.customerId).filter(Boolean) as string[]),
    ]);
    customerMap = new Map(customers.map((c) => [c.id, c]));
    subtitle = `${total} cancelled settlement${total === 1 ? "" : "s"}`;
  } else {
    const result = query ? await searchCompletedBmrIds(query, opts) : await listCompletedBmrIds(opts);
    const ledgers = await getLedgersByIds(result.rows);
    const settlementIds = await getSettlementPaymentIds(result.rows);
    const bmrIds = result.rows;
    const customers = await getCustomersByIds([
      ...new Set(ledgers.map((l) => l.customer_id).filter(Boolean) as string[]),
    ]);
    customerMap = new Map(customers.map((c) => [c.id, c]));
    const ledgerByBmr = new Map(ledgers.map((l) => [l.bmr_id, l]));

    activeRows = bmrIds.map((id) => {
      const l = ledgerByBmr.get(id);
      const settlementId = settlementIds.get(id);
      return {
        bmrId: id,
        bmrNumber: l?.bmr_number ?? 0,
        customerId: l?.customer_id ?? null,
        settlementPaymentId: settlementId ?? "",
        ledger: {
          total_paid: l?.total_paid ?? 0,
          total_payable: l?.total_payable ?? 0,
        },
      };
    }).filter((r) => r.ledger.total_payable > 0);
    total = result.total;
    subtitle = `${total} active settlement${total === 1 ? "" : "s"} · completed BMRs`;
  }

  const base = `/financial/settlements?status=${filter}${query ? `&q=${encodeURIComponent(query)}` : ""}`;

  const emptyState =
    query && (filter === "active" ? activeRows.length === 0 : cancelledRows.length === 0) ? (
      <EmptyState
        title="No matching settlements"
        description={`No ${filter} settlements found for “${query}”. Try a BMR number or customer name.`}
        action={
          <Link
            href="/financial/settlements"
            className="text-[13px] font-medium text-accent hover:underline"
          >
            Clear search
          </Link>
        }
      />
    ) : (filter === "active" ? activeRows.length === 0 : cancelledRows.length === 0) ? (
      <EmptyState
        title={filter === "active" ? "No settlements yet" : "No cancelled settlements"}
        description={
          filter === "active"
            ? "Completed BMRs appear here once a settlement is recorded."
            : "Cancelled settlements appear here when a settlement is reversed."
        }
      />
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settlements"
        subtitle={subtitle}
        actions={
          isAdmin && filter === "active" ? (
            <Link href="/financial/settlements/new">
              <Button size="sm">New Settlement</Button>
            </Link>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={query} placeholder="BMR number or customer…" hiddenFields={{ status: filter }} />
        <SettlementStatusFilter status={filter} q={query} />
      </div>

      {emptyState ?? (
        <div className="overflow-hidden rounded-lg border border-edge bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-2.5">BMR</th>
                  <th scope="col" className="px-4 py-2.5 max-md:hidden">Customer</th>
                  {filter === "active" ? (
                    <>
                      <th scope="col" className="px-4 py-2.5 text-right max-md:hidden" title="Net payments received for this BMR, after refunds">
                        Total paid (net)
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right" title="Original total obligation recorded on the BMR">
                        Total payable
                      </th>
                    </>
                  ) : (
                    <>
                      <th scope="col" className="px-4 py-2.5 max-md:hidden">Settlement date</th>
                      <th scope="col" className="px-4 py-2.5 max-md:hidden">Cancelled</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {filter === "active" ? (
                  activeRows.map((r) => (
                    <tr key={r.bmrId} className="relative hover:bg-surface-muted">
                      <td className="px-4 py-2.5">
                        <Link href={`/bmrs/${r.bmrId}`} className="relative z-10 font-semibold text-foreground hover:underline">
                          BMR {r.bmrNumber}
                        </Link>
                        {r.settlementPaymentId ? (
                          <Link
                            href={`/financial/settlements/${r.settlementPaymentId}`}
                            className="after:absolute after:inset-0 after:content-['']"
                          >
                            <span className="sr-only">View settlement details for BMR {r.bmrNumber}</span>
                          </Link>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 text-muted max-md:hidden">
                        {(r.customerId ? customerMap.get(r.customerId)?.full_name : null) ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-success max-md:hidden">
                        <Money value={r.ledger.total_paid} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-foreground">
                        <Money value={r.ledger.total_payable} />
                      </td>
                    </tr>
                  ))
                ) : (
                  cancelledRows.map((r) => (
                    // One row per cancelled settlement payment; the same BMR can
                    // be cancelled (and re-settled) more than once, so key on the
                    // unique payment id rather than the BMR id.
                    <tr key={`${r.bmrId}:${r.settlementPaymentId}`} className="relative hover:bg-surface-muted">
                      <td className="px-4 py-2.5">
                        <Link href={`/bmrs/${r.bmrId}`} className="relative z-10 font-semibold text-foreground hover:underline">
                          BMR {r.bmrNumber}
                        </Link>
                        <Link
                          href={`/financial/settlements/${r.settlementPaymentId}`}
                          className="after:absolute after:inset-0 after:content-['']"
                        >
                          <span className="sr-only">View cancelled settlement details for BMR {r.bmrNumber}</span>
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 text-muted max-md:hidden">
                        {(r.customerId ? customerMap.get(r.customerId)?.full_name : null) ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-muted font-mono text-[12.5px] max-md:hidden">
                        {formatDate(r.settlementPaymentDate)}
                      </td>
                      <td className="px-4 py-2.5 text-muted font-mono text-[12.5px] max-md:hidden">
                        {formatDate(r.cancelledAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination page={pageNum} pageSize={PAGE_SIZE} total={total} basePath={base} />
        </div>
      )}
    </div>
  );
}