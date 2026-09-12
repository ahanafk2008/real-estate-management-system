import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { runUniversalSearch } from "@/lib/services/search.service";
import type { UniversalSearchResult } from "@/lib/search/types";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/feedback";

export const dynamic = "force-dynamic";

const EMPTY: UniversalSearchResult = {
  query: "",
  normalizedQuery: "",
  intent: "general",
  groups: [],
  total: 0,
  truncated: false,
};

/**
 * Grouped global-search results page. Consumes the SAME runUniversalSearch
 * service as the header dropdown, so normalization, intent detection, scoring,
 * ranking, grouping and per-group caps are provably identical regardless of how
 * the search was started. All reads run server-side through the service's
 * repositories on the cookie-bound Supabase client, so the signed-in user's
 * RLS visibility applies: hidden records never appear here. When every group
 * comes back empty this page is the clean no-results state for the header
 * search; a database failure propagates (it is never rendered as "no results").
 */
export default async function GlobalSearchResultsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireStaff();
  const { q } = await searchParams;
  const query = (q ?? "").trim();

  const result = query ? await runUniversalSearch(query) : EMPTY;
  const noResults = query && result.total === 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Search"
        subtitle={query ? `Results for “${query}”` : "Search customers, BMRs, payments, properties and more"}
      />
      {noResults ? (
        <div className="rounded-lg border border-edge bg-surface">
          <EmptyState
            title={`No results for “${query}”`}
            description="Try a customer name, a BMR number (e.g. BMR 100), a receipt reference, a plot number, or a deed number."
          />
        </div>
      ) : (
        result.groups.map((group) => (
          <section key={group.entity} className="overflow-hidden rounded-lg border border-edge bg-surface">
            <h2 className="flex items-center justify-between border-b border-edge bg-surface-muted px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted">
              <span>
                {group.title}
                <span className="ml-1.5 font-mono text-[10.5px] text-subtle">{group.total}</span>
              </span>
              <Link href={group.allHref} className="text-[11px] font-medium text-accent hover:underline">
                View all
              </Link>
            </h2>
            <ul className="divide-y divide-edge">
              {group.rows.map((row) => (
                <li key={`${group.entity}:${row.id}`}>
                  <Link
                    href={row.href}
                    className="flex items-baseline justify-between gap-3 px-3 py-2.5 hover:bg-surface-muted"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-foreground hover:underline">
                        {row.title}
                      </span>
                      {row.meta ? <span className="block truncate text-xs text-muted">{row.meta}</span> : null}
                      {row.reasons.length > 0 ? (
                        <span className="block truncate text-[11px] text-subtle">{row.reasons.join(" · ")}</span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-xs font-medium text-muted">Open</span>
                  </Link>
                </li>
              ))}
            </ul>
            {group.total > group.rows.length ? (
              <p className="border-t border-edge px-3 py-2 text-[11px] text-subtle">
                Showing {group.rows.length} of {group.total} matches in {group.title}.
              </p>
            ) : null}
          </section>
        ))
      )}
      {result.truncated ? (
        <p className="px-1 text-[11px] text-subtle">
          Some groups were trimmed to keep results focused — refine the query to narrow them down.
        </p>
      ) : null}
    </div>
  );
}

