import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { capabilitiesFor } from "@/lib/permissions";
import { listActiveSettlements, listCancelledSettlements, type CancelledSettlementRow } from "@/lib/repositories/settlement.repository";
import { getLedgersByIds } from "@/lib/repositories/ledger.repository";
import { getCustomersByIds, type CustomerWithPhones } from "@/lib/repositories/customer.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { SettlementStatusFilter } from "./status-filter";
import { formatDate } from "@/utils/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

type SettlementFilter = "active" | "cancelled";

interface ActiveSettlementRow {
  bmrId: string;
  bmrNumber: string;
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
  // Batch 4W: early settlement is a class-A normal operation (STAFF + ADMIN) —
  // it runs through early_settle(), gated by require_company_member().
  const caps = capabilitiesFor(profile.role);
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
    const result = await listCancelledSettlements({ ...opts, query });
    cancelledRows = result.rows;
    total = result.total;
    const customers = await getCustomersByIds([
      ...new Set(cancelledRows.map((r) => r.customerId).filter(Boolean) as string[]),
    ]);
    customerMap = new Map(customers.map((c) => [c.id, c]));
    subtitle = `${total} cancelled settlement${total === 1 ? "" : "s"}`;
  } else {
    const result = await listActiveSettlements(query, opts);
    const ledgers = await getLedgersByIds(result.rows.map((r) => r.bmrId));
    const customers = await getCustomersByIds([
      ...new Set(result.rows.map((r) => r.customerId).filter(Boolean) as string[]),
    ]);
    customerMap = new Map(customers.map((c) => [c.id, c]));
    const ledgerByBmr = new Map(ledgers.map((l) => [l.bmr_id, l]));

    activeRows = result.rows.map((r) => {
      const l = ledgerByBmr.get(r.bmrId);
      return {
        bmrId: r.bmrId,
        bmrNumber: r.bmrNumber,
        customerId: r.customerId,
        settlementPaymentId: r.settlementPaymentId,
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
          caps.normalOperations && filter === "active" ? (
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
          {/* Desktop table, lg+ only. Mobile users get the card list below so
              that Customer, Total paid (net), and the settlement/cancellation
              dates stay visible instead of being hidden by responsive classes. */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-2.5">BMR</th>
                  <th scope="col" className="px-4 py-2.5">Customer</th>
                  {filter === "active" ? (
                    <>
                      <th scope="col" className="px-4 py-2.5 text-right" title="Net payments received for this BMR, after refunds">
                        Total paid (net)
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right" title="Original total obligation recorded on the BMR">
                        Total payable
                      </th>
                    </>
                  ) : (
                    <>
                      <th scope="col" className="px-4 py-2.5">Settlement date</th>
                      <th scope="col" className="px-4 py-2.5">Cancelled</th>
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
                      <td className="px-4 py-2.5 text-muted">
                        {(r.customerId ? customerMap.get(r.customerId)?.full_name : null) ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-success">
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
                      <td className="px-4 py-2.5 text-muted">
                        {(r.customerId ? customerMap.get(r.customerId)?.full_name : null) ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-muted font-mono text-[12.5px]">
                        {formatDate(r.settlementPaymentDate)}
                      </td>
                      <td className="px-4 py-2.5 text-muted font-mono text-[12.5px]">
                        {formatDate(r.cancelledAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {/* Mobile card list, below lg. Mirrors the Development Charges/Payments
              pattern and surfaces every column the desktop table shows, so no
              financial detail is hidden on small screens. */}
          <ul className="divide-y divide-edge-soft lg:hidden">
            {filter === "active"
              ? activeRows.map((r) => (
                  <li key={r.bmrId} className="px-4 py-3 sm:px-5">
                    <div className="flex items-start justify-between gap-3">
                      <Link
                        href={`/bmrs/${r.bmrId}`}
                        className="inline-flex min-h-[44px] min-w-0 items-center break-words font-semibold leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        BMR {r.bmrNumber}
                      </Link>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                      <div className="min-w-0">
                        <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Customer</dt>
                        <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                          {(r.customerId ? customerMap.get(r.customerId)?.full_name : null) ?? "—"}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Total paid (net)</dt>
                        <dd className="mt-0.5 text-[12.5px] font-medium tabular-nums text-success">
                          <Money value={r.ledger.total_paid} />
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Total payable</dt>
                        <dd className="mt-0.5 text-[12.5px] font-medium tabular-nums text-foreground">
                          <Money value={r.ledger.total_payable} />
                        </dd>
                      </div>
                    </dl>
                    {r.settlementPaymentId ? (
                      <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-edge-soft pt-2.5">
                        <Link
                          href={`/financial/settlements/${r.settlementPaymentId}`}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium leading-none text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent btn-transition"
                        >
                          Details
                        </Link>
                      </div>
                    ) : null}
                  </li>
                ))
              : (
                  cancelledRows.map((r) => (
                    <li key={`${r.bmrId}:${r.settlementPaymentId}`} className="px-4 py-3 sm:px-5">
                      <div className="flex items-start justify-between gap-3">
                        <Link
                          href={`/bmrs/${r.bmrId}`}
                          className="inline-flex min-h-[44px] min-w-0 items-center break-words font-semibold leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          BMR {r.bmrNumber}
                        </Link>
                      </div>
                      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                        <div className="min-w-0">
                          <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Customer</dt>
                          <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                            {(r.customerId ? customerMap.get(r.customerId)?.full_name : null) ?? "—"}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Settlement date</dt>
                          <dd className="mt-0.5 break-words font-mono text-[12.5px] text-muted">
                            {formatDate(r.settlementPaymentDate)}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Cancelled</dt>
                          <dd className="mt-0.5 break-words font-mono text-[12.5px] text-muted">
                            {formatDate(r.cancelledAt)}
                          </dd>
                        </div>
                      </dl>
                      <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-edge-soft pt-2.5">
                        <Link
                          href={`/financial/settlements/${r.settlementPaymentId}`}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium leading-none text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent btn-transition"
                        >
                          Details
                        </Link>
                      </div>
                    </li>
                  ))
                )}
          </ul>
          <Pagination page={pageNum} pageSize={PAGE_SIZE} total={total} basePath={base} />
        </div>
      )}
    </div>
  );
}