import { requireAdmin } from "@/lib/server/auth";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { formatDateTime } from "@/utils/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 30;

export default async function AuditLogsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; action?: string }>;
}) {
  await requireAdmin();
  const { page, action } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);

  const result = await listAuditLogs({
    page: pageNum,
    pageSize: PAGE_SIZE,
    ...(action ? { entityType: action } : {}),
  });
  const actors = await getProfilesByIds([...new Set(result.rows.map((r) => r.actor_id ?? ""))].filter(Boolean));
  const actorMap = new Map(actors.map((a) => [a.id, a]));
  const base = "/audit-logs";

  return (
    <div className="space-y-5">
      <PageHeader title="Audit Logs" subtitle="Immutable trail of every important change" backHref="/dashboard" />
      <SearchBar placeholder="Filter by action or entity" />
      {result.rows.length === 0 ? (
        <EmptyState title="No audit events" />
      ) : (
        <div className="overflow-hidden rounded-lg border border-edge bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Entity</th>
                  <th className="px-4 py-2.5 max-md:hidden">Summary</th>
                  <th className="px-4 py-2.5">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-muted">
                    <td className="px-4 py-2.5 text-muted">{formatDateTime(r.created_at)}</td>
                    <td className="px-4 py-2.5">
                      <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-semibold text-foreground">
                        {r.action}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="text-foreground">{r.entity_type}</span>
                      <span className="block font-mono text-xs text-subtle">{r.entity_id.slice(0, 8)}</span>
                    </td>
                    <td className="max-w-[320px] truncate px-4 py-2.5 text-muted max-md:hidden">{r.summary ?? "—"}</td>
                    <td className="px-4 py-2.5 text-muted">{actorMap.get(r.actor_id ?? "")?.full_name ?? "system"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
        </div>
      )}
    </div>
  );
}