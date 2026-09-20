import { requireAdmin } from "@/lib/server/auth";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { listCompanyDirectory } from "@/lib/repositories/profile.repository";
import { shapeActivity } from "@/lib/activity-loader";
import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { ActivityFilterSelect } from "./activity-filters";
import { PageHeader, SearchBar, FilterBar } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/feedback";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

/**
 * ADMIN company activity feed (Batch 4U).
 *
 * Every staff/admin action recorded in audit_logs, company-scoped by the
 * 00071 SELECT policy — Company B can never appear here. Filters (person,
 * action, record type, date range) are shareable GET params; pagination is
 * clamped by the repository.
 */
export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireAdmin();
  const sp = await searchParams;

  const actor = sp.person || undefined;
  const action = sp.action || undefined;
  const recordType = sp.type || undefined;
  const q = sp.q || undefined;
  const day = sp.date || undefined; // YYYY-MM-DD, local "Today" style date pick
  const dateFrom = day ? `${day}T00:00:00` : undefined;
  const dateTo = day ? `${day}T23:59:59.999Z` : undefined;
  const page = Math.max(1, Number(sp.page ?? "1") || 1);

  const [result, directory] = await Promise.all([
    listAuditLogs({
      actorId: actor,
      action,
      entityType: recordType,
      dateFrom,
      dateTo,
      q,
      page,
      pageSize: PAGE_SIZE,
    }),
    listCompanyDirectory(),
  ]);

  const entries = await shapeActivity(result.rows);
  const totalPages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));

  const recordTypes = [...new Set([
    "customers",
    "bmr_accounts",
    "properties",
    "payments",
    "refunds",
    "installments",
    "development_charges",
    "registration_charges",
    "land_registrations",
    "projects",
    "nominees",
    "customer_phone_numbers",
    "customer_documents",
    "bmr_documents",
    "ownership_history",
    "bmr_properties",
    "profiles",
  ])];
  const actions = ["CREATE", "UPDATE", "DELETE", "RESTORE"].sort();

  /* Same option lists (values, order, empty "All …" default) the native
     selects rendered — the Meridian dropdowns submit the identical GET fields. */
  const personOptions = [
    { value: "", label: "All people" },
    ...directory.map((p) => ({ value: p.id, label: p.full_name })),
  ];
  const actionOptions = [
    { value: "", label: "All actions" },
    ...actions.map((a) => ({ value: a, label: a })),
  ];
  const recordTypeOptions = [
    { value: "", label: "All records" },
    ...recordTypes.map((t) => ({ value: t, label: t.replaceAll("_", " ") })),
  ];

  const paginationHref = () => {
    // Base path carrying every active filter; Pagination appends ?page=N
    // (or &page=N when filters are present).
    const params = new URLSearchParams();
    if (actor) params.set("person", actor);
    if (action) params.set("action", action);
    if (recordType) params.set("type", recordType);
    if (day) params.set("date", day);
    if (q) params.set("q", q);
    const qs = params.toString();
    return qs ? `/activity?${qs}` : "/activity";
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Company"
        title="Activity"
        subtitle="Every action by your company's staff and admins — automatically recorded, immutable"
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={q} placeholder="Search activity…" hiddenFields={{ person: actor, action, type: recordType, date: day }} />
        <form method="get" className="contents">
          {/* The Meridian dropdowns own the person/action/type GET fields and
              the date picker below owns "date", so changing a filter keeps the
              picked day. Only the search query needs a carrier: it lives in the
              sibling SearchBar form. (A hidden "date" here would submit the day
              twice — "date=a&date=a" — which the page reads as one comma-joined
              value and Postgres rejects as an invalid timestamp.) */}
          {q ? <input type="hidden" name="q" value={q} /> : null}
          <FilterBar>
            <ActivityFilterSelect
              name="person"
              defaultValue={actor ?? ""}
              options={personOptions}
              ariaLabel="Filter by person"
            />
            <ActivityFilterSelect
              name="action"
              defaultValue={action ?? ""}
              options={actionOptions}
              ariaLabel="Filter by action"
            />
            <ActivityFilterSelect
              name="type"
              defaultValue={recordType ?? ""}
              options={recordTypeOptions}
              ariaLabel="Filter by record type"
            />
            <input
              type="date"
              name="date"
              defaultValue={day ?? ""}
              className="h-8 rounded-[6px] border border-edge bg-surface px-2 text-[12.5px] text-foreground"
            />
            <button
              type="submit"
              className="h-8 rounded-[6px] border border-edge bg-surface px-3 text-[12.5px] font-medium text-foreground hover:bg-surface-muted"
            >
              Apply
            </button>
          </FilterBar>
        </form>
      </div>

      {entries.length === 0 ? (
        <EmptyState title="No activity" description="Nothing recorded for the selected filters." />
      ) : (
        <ActivityTimeline entries={entries} title={result.total > PAGE_SIZE ? `Showing ${entries.length} of ${result.total}` : undefined} />
      )}

      {totalPages > 1 ? (
        <Pagination page={page} pageSize={PAGE_SIZE} total={result.total} basePath={paginationHref()} />
      ) : null}
    </div>
  );
}
