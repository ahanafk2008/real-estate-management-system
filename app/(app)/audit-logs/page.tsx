import { requireAdmin } from "@/lib/server/auth";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { enrichAuditLogs } from "@/lib/audit-enrichment";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { AuditLogsTable } from "./AuditLogsTable";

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
  const enrichmentResult = await enrichAuditLogs(result.rows);
  const enrichmentMap = enrichmentResult.enrichment;
  const base = "/audit-logs";

  if (!result.rows || result.rows.length === 0) {
    return (
      <div className="space-y-5">
        <PageHeader title="Audit Logs" subtitle="Immutable trail of every important change" backHref="/dashboard" />
        <SearchBar placeholder="Filter by action or entity" />
        <EmptyState title="No audit events" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Audit Logs" subtitle="Immutable trail of every important change" backHref="/dashboard" />
      <SearchBar placeholder="Filter by action or entity" />
      <AuditLogsTable rows={result.rows} actorMap={actorMap} enrichment={enrichmentMap} />
      <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
    </div>
  );
}