import { Suspense } from "react";
import Link from "next/link";
import { requireAdmin } from "@/lib/server/auth";
import {
  listDeletedRecords,
  recordIdentifier,
  entityLabel,
} from "@/lib/repositories/trash.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { TrashRowActions } from "@/components/trash/TrashRowActions";
import { TrashFilters } from "@/components/trash/TrashFilters";
import { formatDateTime } from "@/utils/format";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 20;

function buildBase(q?: string, type?: string): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (type) params.set("type", type);
  const qs = params.toString();
  return qs ? `/trash?${qs}` : "/trash";
}

async function loadTrash(q: string, type: string, page: number) {
  const result = await listDeletedRecords({
    page,
    pageSize: PAGE_SIZE,
    entityType: type || undefined,
    query: q || undefined,
  });
  const actors =
    result.rows.length > 0
      ? await getProfilesByIds(
          [...new Set(result.rows.map((r) => r.deleted_by).filter(Boolean))] as string[],
        )
      : [];
  return { result, actors };
}

type LoadedTrash = Awaited<ReturnType<typeof loadTrash>>;

export default async function TrashPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; type?: string; page?: string }>;
}) {
  await requireAdmin();
  const { q, type, page } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Trash"
        subtitle="Soft-deleted records within the 90-day recovery window"
        backHref="/dashboard"
      />

      <TrashFilters q={q} type={type} />

      <Suspense fallback={<LoadingState label="Loading trash…" />}>
        <TrashList q={q ?? ""} type={type ?? ""} page={pageNum} />
      </Suspense>
    </div>
  );
}

async function TrashList({ q, type, page }: { q: string; type: string; page: number }) {
  // Data loading is isolated from rendering so that render errors are never
  // silently swallowed by a try/catch (React requires an error boundary for
  // those). A rejected load is captured via .then(onFulfilled, onRejected) and
  // surfaced as a dedicated error state below.
  const outcome = await loadTrash(q, type, page).then(
    (data: LoadedTrash) => ({ ok: true as const, data }),
    (error) => ({ ok: false as const, error }),
  );

  if (!outcome.ok) {
    return (
      <div className="space-y-3">
        <ErrorState
          title="Could not load trash"
          description={(outcome.error as Error)?.message ?? "An unexpected error occurred."}
        />
        <Link
          href={buildBase(q || undefined, type || undefined)}
          className="text-sm font-medium text-foreground underline-offset-2 hover:underline"
        >
          Retry
        </Link>
      </div>
    );
  }

  const { result, actors } = outcome.data;

  if (result.rows.length === 0) {
    return (
      <EmptyState
        title={q || type ? "No matching records" : "Trash is empty"}
        description={
          q || type
            ? "Try adjusting your filters."
            : "Soft-deleted records appear here for up to 90 days."
        }
      />
    );
  }

  const actorMap = new Map(actors.map((a) => [a.id, a.full_name]));
  const base = buildBase(q || undefined, type || undefined);

  return (
    <div className="overflow-hidden rounded-lg border border-edge bg-surface">
      {/* Desktop table (>=1024px) */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Record</th>
              <th className="px-3 py-2">Deleted at</th>
              <th className="px-3 py-2">Deleted by</th>
              <th className="px-3 py-2">Purges after</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-edge">
            {result.rows.map((r) => (
              <tr key={r.id} className="align-top hover:bg-surface-muted">
                <td className="px-3 py-2.5">
                  <span className="block font-medium text-foreground truncate">
                    {recordIdentifier(r.entity_type, r.restore_payload)}
                  </span>
                  <span className="block text-xs text-muted">{entityLabel(r.entity_type)}</span>
                  <span className="block font-mono text-xs text-subtle">
                    {r.entity_id.slice(0, 8)}…
                  </span>
                </td>
                <td className="px-3 py-2.5 text-muted">{formatDateTime(r.deleted_at)}</td>
                <td className="px-3 py-2.5 text-muted">
                  {actorMap.get(r.deleted_by ?? "") ?? "—"}
                </td>
                <td className="px-3 py-2.5 text-muted">{formatDateTime(r.purge_after)}</td>
                <td className="px-3 py-2.5 text-right">
                    <TrashRowActions
                      record={r}
                      actorName={actorMap.get(r.deleted_by ?? "") ?? "—"}
                      label={entityLabel(r.entity_type)}
                      identifier={recordIdentifier(r.entity_type, r.restore_payload)}
                    />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards (<1024px) */}
      <ul className="divide-y divide-edge-soft lg:hidden">
        {result.rows.map((r) => (
          <li key={r.id} className="px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="break-words font-medium leading-snug text-foreground">
                {recordIdentifier(r.entity_type, r.restore_payload)}
              </p>
              <p className="mt-0.5 text-xs text-muted">{entityLabel(r.entity_type)}</p>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Deleted at</dt>
                <dd className="mt-0.5 break-words text-[12.5px] text-muted">{formatDateTime(r.deleted_at)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Deleted by</dt>
                <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                  {actorMap.get(r.deleted_by ?? "") ?? "—"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">Purges after</dt>
                <dd className="mt-0.5 break-words text-[12.5px] text-muted">{formatDateTime(r.purge_after)}</dd>
              </div>
            </dl>
            <div className="mt-3 flex items-center justify-end border-t border-edge-soft pt-2.5">
              <TrashRowActions
                record={r}
                actorName={actorMap.get(r.deleted_by ?? "") ?? "—"}
                label={entityLabel(r.entity_type)}
                identifier={recordIdentifier(r.entity_type, r.restore_payload)}
              />
            </div>
          </li>
        ))}
      </ul>
      <Pagination page={page} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
    </div>
  );
}
