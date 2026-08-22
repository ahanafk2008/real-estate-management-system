import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listOwnershipTransfers } from "@/lib/repositories/ownership.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { formatDate } from "@/utils/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function OwnershipTransfersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requireStaff();
  const { page } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);

  const result = await listOwnershipTransfers({ page: pageNum, pageSize: PAGE_SIZE });
  const ledgers = await Promise.all(result.rows.map((r) => getLedger(r.bmr_id)));
  const owners = await getCustomersByIds([...new Set(result.rows.map((r) => r.owner_customer_id))]);
  const ownerMap = new Map(owners.map((c) => [c.id, c]));
  const staff = await getProfilesByIds([...new Set(result.rows.map((r) => r.performed_by))]);
  const staffMap = new Map(staff.map((p) => [p.id, p]));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ownership Transfers"
        subtitle={`${result.total} ownership event${result.total === 1 ? "" : "s"}`}
        backHref="/dashboard"
        actions={
          <Link href="/ownership/transfers/new" className="text-sm font-medium text-foreground underline underline-offset-4 hover:text-muted">
            New transfer
          </Link>
        }
      />
      {result.rows.length === 0 ? (
        <EmptyState title="No transfers yet" />
      ) : (
        <div className="overflow-hidden rounded-lg border border-edge bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">BMR</th>
                  <th className="px-4 py-2.5">Owner</th>
                  <th className="px-4 py-2.5 max-md:hidden">Valid until</th>
                  <th className="px-4 py-2.5 max-md:hidden">Performed by</th>
                  <th className="px-4 py-2.5 max-lg:hidden">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((r) => {
                  const ledger = ledgers[result.rows.indexOf(r)];
                  const isCurrent = r.valid_to === null;
                  return (
                    <tr key={r.id} className="hover:bg-surface-muted">
                      <td className="px-4 py-2.5 text-muted">{formatDate(r.valid_from)}</td>
                      <td className="px-4 py-2.5">
                        <Link href={`/bmrs/${r.bmr_id}`} className="text-foreground hover:underline">
                          BMR {ledger?.bmr_number ?? "—"}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 font-medium text-foreground">
                        {ownerMap.get(r.owner_customer_id)?.full_name ?? "—"}{" "}
                        {isCurrent ? (
                          <span className="ml-1 rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-semibold text-success">
                            Current
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 text-muted max-md:hidden">
                        {r.valid_to ? formatDate(r.valid_to) : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-muted max-md:hidden">
                        {staffMap.get(r.performed_by)?.full_name ?? "—"}
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-2.5 text-muted max-lg:hidden">{r.notes ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath="/ownership/transfers" />
        </div>
      )}
    </div>
  );
}