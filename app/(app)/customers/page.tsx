import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listCustomers, searchCustomers } from "@/lib/repositories/customer.repository";
import { listLedger } from "@/lib/repositories/ledger.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/feedback";
import { formatDate } from "@/utils/format";
import { CustomerRemoveButton } from "@/components/lifecycle/remove-button";
import { capabilitiesFor } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { profile } = await requireStaff();
  const caps = capabilitiesFor(profile.role);
  const { q, page } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);

  const opts = { page: pageNum, pageSize: PAGE_SIZE };
  const result = q?.trim() ? await searchCustomers(q.trim(), opts) : await listCustomers(opts);

  const ledgers = await Promise.all(
    result.rows.map((c) => listLedger({ customerId: c.id, pageSize: 200 }))
  );
  const bmrCounts = new Map(result.rows.map((c, i) => [c.id, ledgers[i].total]));
  const activeCounts = new Map(
    result.rows.map((c, i) => [c.id, ledgers[i].rows.filter((r) => r.bmr_status === "ACTIVE").length])
  );

  const base = `/customers?q=${encodeURIComponent(q ?? "")}`;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customers"
        subtitle={`${result.total} customer${result.total === 1 ? "" : "s"}`}
        actions={
          caps.normalOperations ? (
            <Link href="/customers/new">
              <Button size="sm">New Customer</Button>
            </Link>
          ) : null
        }
      />

      <SearchBar defaultValue={q} placeholder="Search name, phone or NID…" />

      <div className="overflow-hidden rounded-lg border border-edge bg-surface">
        {result.rows.length === 0 ? (
          <EmptyState title="No customers found" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted">
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">Name</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">Phone</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">NID</th>
                  <th className="px-3 py-2 text-center text-xs font-medium uppercase tracking-wide text-muted">BMRs</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-sm:hidden">Status</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">Created</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((c) => (
                  <tr key={c.id} className="hover:bg-surface-muted">
                    <td className="px-3 py-2.5">
                      <Link href={`/customers/${c.id}`} className="font-medium text-foreground hover:underline">
                        {c.full_name}
                      </Link>
                      <p className="text-xs text-muted lg:hidden">{c.phone}</p>
                    </td>
                    <td className="px-3 py-2.5 text-muted max-lg:hidden">{c.phone}</td>
                    <td className="px-3 py-2.5 text-muted max-lg:hidden">{c.nid ?? "—"}</td>
                    <td className="px-3 py-2.5 text-center text-foreground">
                      {bmrCounts.get(c.id) ?? 0}
                      <span className="text-xs text-subtle"> ({activeCounts.get(c.id) ?? 0} active)</span>
                    </td>
                    <td className="px-3 py-2.5 max-sm:hidden">
                      <StatusPill status={c.status} />
                    </td>
                    <td className="px-3 py-2.5 text-muted max-lg:hidden">{formatDate(c.created_at)}</td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Link href={`/customers/${c.id}`} className="text-xs font-medium text-muted hover:text-foreground">
                          Open
                        </Link>
                        {caps.destructiveOperations && !c.deleted_at && c.status === "ACTIVE" ? (
                          <CustomerRemoveButton customerId={c.id} name={c.full_name} />
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
      </div>
    </div>
  );
}