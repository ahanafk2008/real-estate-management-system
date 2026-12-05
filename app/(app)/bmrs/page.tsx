import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { searchLedger, listLedger } from "@/lib/repositories/ledger.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getProjectsByIds } from "@/lib/repositories/project.repository";
import { listBmrPropertiesByBmrs } from "@/lib/repositories/property.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/feedback";
import { Icon } from "@/components/layout/icons";
import { capabilitiesFor } from "@/lib/permissions";
import type { BmrStatus } from "@/lib/supabase/types";
import { getMessages } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function BmrListPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; page?: string }>;
}) {
  const { profile } = await requireStaff();
  const caps = capabilitiesFor(profile.role);
  const { q, status, page } = await searchParams;
  const { messages: m } = await getMessages();
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: BmrStatus | undefined =
    status === "ACTIVE" || status === "CANCELLED" ? status : undefined;

  const opts = { page: pageNum, pageSize: PAGE_SIZE, bmrStatus: statusFilter };
  const result = q?.trim() ? await searchLedger(q.trim(), opts) : await listLedger(opts);

  const [customers, projects, links] = await Promise.all([
    getCustomersByIds([...new Set(result.rows.map((r) => r.customer_id))]),
    getProjectsByIds([...new Set(result.rows.map((r) => r.project_id))]),
    listBmrPropertiesByBmrs(result.rows.map((r) => r.bmr_id)),
  ]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const plotCount = new Map<string, number>();
  for (const link of links) {
    plotCount.set(link.bmr_id, (plotCount.get(link.bmr_id) ?? 0) + 1);
  }

  const base = `/bmrs?q=${encodeURIComponent(q ?? "")}&status=${statusFilter ?? ""}`;

  return (
    <div className="space-y-4">
      <PageHeader
        title={m.bmrs.title}
        subtitle={m.bmrs.subtitle}
        actions={
          caps.normalOperations ? (
            <Link href="/bmrs/new">
              <Button size="sm" className="min-h-11 sm:min-h-0">{m.shell.newBmr}</Button>
            </Link>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar
          defaultValue={q}
          placeholder={m.bmrs.searchPlaceholder}
          hiddenFields={{ status: statusFilter }}
        />
        <div className="flex gap-1 rounded-md border border-edge p-0.5">
          {[
            { label: m.bmrs.filters.all, value: "" },
            { label: m.bmrs.filters.active, value: "ACTIVE" },
            { label: m.bmrs.filters.cancelled, value: "CANCELLED" },
          ].map((f) => (
            <Link
              key={f.value}
              href={`/bmrs?q=${encodeURIComponent(q ?? "")}&status=${f.value}`}
              className={
                "inline-flex min-h-11 min-w-11 items-center justify-center rounded px-3 py-1 text-xs font-medium filter-chip sm:min-h-7 sm:min-w-0 sm:justify-start " +
                ((statusFilter ?? "") === f.value
                  ? "bg-accent text-accent-foreground"
                  : "text-muted hover:bg-surface-muted hover:text-foreground")
              }
            >
              {f.label}
            </Link>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-edge bg-surface">
        {result.rows.length === 0 ? (
          <EmptyState title={m.bmrs.empty} description={m.bmrs.emptyHint} />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted">
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">{m.bmrs.columns.bmr}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-md:hidden">{m.bmrs.columns.customer}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">{m.bmrs.columns.project}</th>
                  <th className="px-3 py-2 text-center text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">{m.bmrs.columns.plots}</th>
                  <th className="px-3 py-2 text-right text-xs font-medium uppercase tracking-wide text-muted">{m.bmrs.columns.remaining}</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-sm:hidden">{m.bmrs.columns.status}</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((r) => (
                  <tr key={r.bmr_id} className="hover:bg-surface-muted">
                    <td className="px-3 py-2.5">
                      <Link href={`/bmrs/${r.bmr_id}`} className="font-semibold text-foreground hover:underline">
                        BMR {r.bmr_number}
                      </Link>
                      <p className="text-xs text-muted max-md:block md:hidden">{customerMap.get(r.customer_id)?.full_name}</p>
                    </td>
                    <td className="px-3 py-2.5 text-foreground max-md:hidden">
                      {customerMap.get(r.customer_id)?.full_name ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-muted max-lg:hidden">
                      {projectMap.get(r.project_id)?.name ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-center text-foreground max-lg:hidden">
                      {plotCount.get(r.bmr_id) ?? 0}
                    </td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums text-foreground">
                      <Money value={r.remaining} />
                    </td>
                    <td className="px-3 py-2.5 max-sm:hidden">
                      <StatusPill status={r.bmr_status} label={m.status[r.bmr_status]} />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Link href={`/bmrs/${r.bmr_id}`} className="text-xs font-medium text-muted hover:text-foreground">
                        {m.common.open}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <ul className="divide-y divide-edge-soft lg:hidden">
              {result.rows.map((r) => (
                <li key={r.bmr_id} className="px-4 py-3 sm:px-5">
                  <div className="flex items-start justify-between gap-3">
                    <Link
                      href={`/bmrs/${r.bmr_id}`}
                      className="inline-flex min-h-[44px] min-w-0 items-center break-all font-semibold leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      BMR {r.bmr_number}
                    </Link>
                    <StatusPill status={r.bmr_status} label={m.status[r.bmr_status]} className="mt-px shrink-0" />
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.bmrs.columns.customer}</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                        {customerMap.get(r.customer_id)?.full_name ?? "—"}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.bmrs.columns.project}</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                        {projectMap.get(r.project_id)?.name ?? "—"}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.bmrs.columns.plots}</dt>
                      <dd className="mt-0.5 text-[12.5px] text-foreground">{plotCount.get(r.bmr_id) ?? 0}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.bmrs.columns.remaining}</dt>
                      <dd className="mt-0.5 text-[12.5px] font-medium tabular-nums text-foreground">
                        <Money value={r.remaining} />
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-edge-soft pt-2.5">
                    <Link
                      href={`/bmrs/${r.bmr_id}`}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium leading-none text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent btn-transition"
                    >
                      {m.common.open}
                      <Icon name="arrow" className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        <Pagination page={result.page} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
      </div>
    </div>
  );
}