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
import { Icon } from "@/components/layout/icons";
import { getMessages } from "@/lib/i18n/server";
import { fmt } from "@/lib/i18n/catalog";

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
  const { messages: m } = await getMessages();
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
        title={m.customers.title}
        subtitle={result.total === 1 ? fmt(m.customers.countSubtitle, { count: result.total, plural: "" }) : fmt(m.customers.countSubtitle, { count: result.total, plural: "s" })}
        actions={
          caps.normalOperations ? (
            <Link href="/customers/new">
              <Button size="sm" className="min-h-11 sm:min-h-0">{m.customers.newCustomer}</Button>
            </Link>
          ) : null
        }
      />

      <SearchBar defaultValue={q} placeholder={m.customers.searchPlaceholder} />

      <div className="overflow-hidden rounded-lg border border-edge bg-surface">
        {result.rows.length === 0 ? (
          <EmptyState title={m.customers.empty} />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted">
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">{m.customers.columns.name}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">{m.customers.columns.phone}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">{m.customers.columns.nid}</th>
                  <th className="px-3 py-2 text-center text-xs font-medium uppercase tracking-wide text-muted">{m.customers.columns.bmrs}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-sm:hidden">{m.customers.columns.status}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">{m.customers.columns.created}</th>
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
                      <span className="text-xs text-subtle"> {fmt(m.customers.activeCount, { count: activeCounts.get(c.id) ?? 0, active: m.common.active })}</span>
                    </td>
                    <td className="px-3 py-2.5 max-sm:hidden">
                      <StatusPill status={c.status} label={m.status[c.status]} />
                    </td>
                    <td className="px-3 py-2.5 text-muted max-lg:hidden">{formatDate(c.created_at)}</td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Link href={`/customers/${c.id}`} className="text-xs font-medium text-muted hover:text-foreground">
                          {m.common.open}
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
            <ul className="divide-y divide-edge-soft lg:hidden">
              {result.rows.map((c) => (
                <li key={c.id} className="px-4 py-3 sm:px-5">
                  <div className="flex items-start justify-between gap-3">
                    <Link
                      href={`/customers/${c.id}`}
                      className="inline-flex min-h-[44px] min-w-0 items-center wrap-anywhere font-medium leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {c.full_name}
                    </Link>
                    <StatusPill status={c.status} label={m.status[c.status]} className="mt-px shrink-0" />
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.customers.columns.phone}</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">{c.phone}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.customers.columns.nid}</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">{c.nid ?? "—"}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.customers.columns.bmrs}</dt>
                      <dd className="mt-0.5 text-[12.5px] text-foreground">
                        {bmrCounts.get(c.id) ?? 0}
                        <span className="text-subtle"> {fmt(m.customers.activeCount, { count: activeCounts.get(c.id) ?? 0, active: m.common.active })}</span>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.customers.columns.created}</dt>
                      <dd className="mt-0.5 text-[12.5px] text-muted">{formatDate(c.created_at)}</dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-edge-soft pt-2.5">
                    <Link
                      href={`/customers/${c.id}`}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium leading-none text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent btn-transition"
                    >
                      {m.common.open}
                      <Icon name="arrow" className="h-3.5 w-3.5" />
                    </Link>
                    {caps.destructiveOperations && !c.deleted_at && c.status === "ACTIVE" ? (
                      <CustomerRemoveButton customerId={c.id} name={c.full_name} />
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
      </div>
    </div>
  );
}