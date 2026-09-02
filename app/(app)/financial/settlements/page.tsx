import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listCompletedBmrIds, searchCompletedBmrIds } from "@/lib/repositories/bmr.repository";
import { getSettlementPaymentIds } from "@/lib/repositories/settlement.repository";
import { getLedgersByIds } from "@/lib/repositories/ledger.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; q?: string }>;
}) {
  const { profile } = await requireStaff();
  const isAdmin = profile.role === "ADMIN";
  const { page, q } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const query = q?.trim() ?? "";

  const opts = { page: pageNum, pageSize: PAGE_SIZE };
  const result = query ? await searchCompletedBmrIds(query, opts) : await listCompletedBmrIds(opts);

  const ledgers = await getLedgersByIds(result.rows);
  const settlementIds = await getSettlementPaymentIds(result.rows);
  const customers = await getCustomersByIds([
    ...new Set(ledgers.map((l) => l.customer_id).filter(Boolean) as string[]),
  ]);
  const ledgerByBmr = new Map(ledgers.map((l) => [l.bmr_id, l]));
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  const base = `/financial/settlements?q=${encodeURIComponent(query)}`;

  const emptyState =
    query && result.rows.length === 0 ? (
      <EmptyState
        title="No matching settlements"
        description={`No settlements found for “${query}”. Try a BMR number or customer name.`}
        action={
          <Link
            href="/financial/settlements"
            className="text-[13px] font-medium text-accent hover:underline"
          >
            Clear search
          </Link>
        }
      />
    ) : result.rows.length === 0 ? (
      <EmptyState
        title="No settlements yet"
        description="Completed BMRs appear here once a settlement is recorded."
      />
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settlements"
        subtitle={`${result.total} settlement${result.total === 1 ? "" : "s"} · completed BMRs`}
        actions={
          isAdmin ? (
            <Link href="/financial/settlements/new">
              <Button size="sm">New Settlement</Button>
            </Link>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={query} placeholder="BMR number or customer…" />
      </div>

      {emptyState ?? (
        <div className="overflow-hidden rounded-lg border border-edge bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-2.5">BMR</th>
                  <th scope="col" className="px-4 py-2.5 max-md:hidden">Customer</th>
                  <th scope="col" className="px-4 py-2.5 text-right max-md:hidden" title="Net payments received for this BMR, after refunds">
                    Total paid (net)
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right" title="Original total obligation recorded on the BMR">
                    Total payable
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((id) => {
                  const l = ledgerByBmr.get(id);
                  if (!l) return null;
                  return (
                    <tr key={id} className="relative hover:bg-surface-muted">
                      <td className="px-4 py-2.5">
                        <Link href={`/bmrs/${l.bmr_id}`} className="relative z-10 font-semibold text-foreground hover:underline">
                          BMR {l.bmr_number}
                        </Link>
                        {settlementIds.get(id) ? (
                          /* Stretched link: the whole row opens the Settlement
                             Details page. It is a sibling of the BMR link (never
                             nested) and the BMR link stays clickable above it. */
                          <Link
                            href={`/financial/settlements/${settlementIds.get(id)}`}
                            className="after:absolute after:inset-0 after:content-['']"
                          >
                            <span className="sr-only">View settlement details for BMR {l.bmr_number}</span>
                          </Link>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 text-muted max-md:hidden">
                        {l.customer_id ? customerMap.get(l.customer_id)?.full_name ?? "—" : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-success max-md:hidden">
                        <Money value={l.total_paid} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-foreground">
                        <Money value={l.total_payable} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
        </div>
      )}
    </div>
  );
}