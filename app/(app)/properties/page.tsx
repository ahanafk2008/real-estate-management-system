import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listProperties, searchProperties } from "@/lib/repositories/property.repository";
import { listBmrPropertiesByProperties, getBmrsByIds } from "@/lib/repositories/bmr.repository";
import { getProjectsByIds } from "@/lib/repositories/project.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/feedback";
import { Icon } from "@/components/layout/icons";
import { PropertyCard } from "@/components/property/property-card";
import { Button } from "@/components/ui/button";
import { capabilitiesFor } from "@/lib/permissions";
import type { PropertyStatus } from "@/lib/supabase/types";
import { getMessages } from "@/lib/i18n/server";
import { fmt } from "@/lib/i18n/catalog";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

const STATUS_FILTERS: { labelKey: "all" | "available" | "booked" | "sold"; value: "" | PropertyStatus }[] = [
  { labelKey: "all", value: "" },
  { labelKey: "available", value: "AVAILABLE" },
  { labelKey: "booked", value: "BOOKED" },
  { labelKey: "sold", value: "SOLD" },
];

type ViewMode = "grid" | "list";

function isViewMode(v: string | undefined): v is ViewMode {
  return v === "grid" || v === "list";
}

export default async function PropertiesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; page?: string; view?: string }>;
}) {
  const { profile } = await requireStaff();
  const caps = capabilitiesFor(profile.role);
  const { q, status, page, view } = await searchParams;
  const { messages: m } = await getMessages();
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: PropertyStatus | undefined =
    status === "AVAILABLE" || status === "BOOKED" || status === "SOLD" ? status : undefined;
  const viewMode: ViewMode = isViewMode(view) ? view : "grid";

  const opts = { page: pageNum, pageSize: PAGE_SIZE, status: statusFilter };
  const result = q?.trim() ? await searchProperties(q.trim(), opts) : await listProperties(opts);

  const [projects, links] = await Promise.all([
    getProjectsByIds([...new Set(result.rows.map((r) => r.project_id))]),
    listBmrPropertiesByProperties(result.rows.map((r) => r.id)),
  ]);
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const byProperty = new Map<string, typeof links>();
  for (const l of links) {
    const arr = byProperty.get(l.property_id) ?? [];
    arr.push(l);
    byProperty.set(l.property_id, arr);
  }
  const latestByProperty = new Map<string, (typeof links)[number]>();
  for (const [pid, arr] of byProperty) {
    arr.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    latestByProperty.set(pid, arr[0]);
  }

  const relevantBmrIds = [...new Set(latestByProperty.values().map((l) => l.bmr_id))];
  const bmrs = await getBmrsByIds(relevantBmrIds);
  const bmrById = new Map(bmrs.map((b) => [b.id, b]));

  const customerIds = [...new Set(bmrs.map((b) => b.customer_id))];
  const customers = await getCustomersByIds(customerIds);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  const base = `/properties?q=${encodeURIComponent(q ?? "")}&status=${statusFilter ?? ""}`;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={m.shell.eyebrows.inventory}
        title={m.properties.title}
        subtitle={fmt(m.properties.countSubtitle, { count: result.total })}
        actions={
          caps.normalOperations ? (
            <Link href="/properties/new">
              <Button size="sm" className="min-h-11 sm:min-h-0">{m.shell.newProperty}</Button>
            </Link>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SearchBar
            defaultValue={q}
            placeholder={m.properties.searchPlaceholder}
            hiddenFields={{ status: statusFilter, view: viewMode }}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {STATUS_FILTERS.map((f) => {
              const isActive = (statusFilter ?? "") === f.value;
              const params = new URLSearchParams();
              if (q) params.set("q", q);
              if (f.value) params.set("status", f.value);
              if (viewMode) params.set("view", viewMode);
              const href = `/properties?${params.toString()}`;
              return (
                <Link
                  key={f.value}
                  href={href}
                  className={
                    "rounded-full border px-3.5 py-1.5 text-[12.3px] filter-chip " +
                    (isActive
                      ? "border-accent-strong bg-accent-wash font-medium text-foreground"
                      : "border-edge text-muted hover:border-edge-strong hover:text-foreground")
                  }
                >
                  {m.properties.filters[f.labelKey]}
                </Link>
              );
            })}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 rounded-[7px] border border-edge p-0.5">
          {(["grid", "list"] as const).map((v) => {
            const isActive = viewMode === v;
            const params = new URLSearchParams();
            if (q) params.set("q", q);
            if (statusFilter) params.set("status", statusFilter);
            params.set("view", v);
            const href = `/properties?${params.toString()}`;
            return (
              <Link
                key={v}
                href={href}
                aria-pressed={isActive}
                className={
                  "inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-[12.5px] font-medium filter-chip " +
                  (isActive
                    ? "bg-surface-muted text-foreground"
                    : "text-muted hover:text-foreground")
                }
              >
                <Icon name={v === "grid" ? "grid2" : "list"} className="h-3.5 w-3.5" />
                {v === "grid" ? m.properties.view.grid : m.properties.view.list}
              </Link>
            );
          })}
        </div>
      </div>

      {result.rows.length === 0 ? (
        <EmptyState title={m.properties.empty} description={m.properties.emptyHint} />
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-[18px]">
          {result.rows.map((p) => {
            const link = latestByProperty.get(p.id);
            const bmr = link ? bmrById.get(link.bmr_id) : undefined;
            const customer = bmr ? customerMap.get(bmr.customer_id) : undefined;
            return (
              <PropertyCard
                key={p.id}
                property={p}
                projectName={projectMap.get(p.project_id)?.name}
                ownerLabel={customer?.full_name}
                bmrNumber={bmr?.bmr_number}
                pricePlaceholder={m.properties.priceNotStated}
              />
            );
          })}
        </div>
      ) : (
        <div className="overflow-hidden rounded-[10px] border border-edge-soft bg-surface">
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full">
              <thead>
                <tr className="border-b border-edge-soft">
                  <th className="px-4 py-2.5 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle sm:px-5">{m.properties.columns.plot}</th>
                  <th className="px-3 py-2.5 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">{m.properties.columns.project}</th>
                  <th className="px-3 py-2.5 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">{m.properties.columns.ownerBmr}</th>
                  <th className="px-3 py-2.5 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">{m.properties.columns.size}</th>
                  <th className="px-3 py-2.5 text-right font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">{m.properties.columns.price}</th>
                  <th className="px-3 py-2.5 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle">{m.properties.columns.status}</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((p) => {
                  const link = latestByProperty.get(p.id);
                  const bmr = link ? bmrById.get(link.bmr_id) : undefined;
                  const customer = bmr ? customerMap.get(bmr.customer_id) : undefined;
                  return (
                    <tr
                      key={p.id}
                      className="border-b border-edge-soft/70 transition-colors last:border-b-0 hover:bg-surface-muted"
                    >
                      <td className="px-4 py-2.5 sm:px-5">
                        <Link
                          href={`/properties/${p.id}`}
                          className="font-mono text-[12.5px] text-foreground hover:underline"
                        >
                          {p.plot_number}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-foreground">
                        {projectMap.get(p.project_id)?.name ?? "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        {customer ? (
                          <div>
                            <p className="text-[13px] text-foreground">{customer.full_name}</p>
                            {bmr ? (
                              <Link
                                href={`/bmrs/${bmr.id}`}
                                className="font-mono text-[11px] text-muted hover:text-foreground"
                              >
                                BMR {bmr.bmr_number}
                              </Link>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[12.5px] text-subtle">—</span>
                        )}
                      </td>
                      <td align="right" className="px-3 py-2.5 font-mono text-[12.5px] text-muted">
                        {p.size != null ? `${p.size}${p.size_unit ? ` ${p.size_unit}` : ""}` : "—"}
                      </td>
                      <td align="right" className="px-3 py-2.5">
                        <Money value={p.price} placeholder={m.properties.priceNotStated} className="text-[12.9px] font-medium" />
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusPill status={p.status} label={m.status[p.status]} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-edge-soft lg:hidden">
            {result.rows.map((p) => {
              const link = latestByProperty.get(p.id);
              const bmr = link ? bmrById.get(link.bmr_id) : undefined;
              const customer = bmr ? customerMap.get(bmr.customer_id) : undefined;
              return (
                <li key={p.id} className="px-4 py-3 sm:px-5">
                  <div className="flex items-start justify-between gap-3">
                    <Link
                      href={`/properties/${p.id}`}
                      className="inline-flex min-h-[44px] min-w-0 flex-1 items-center break-all font-mono text-[13px] font-medium leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {p.plot_number}
                    </Link>
                    <StatusPill status={p.status} label={m.status[p.status]} className="mt-px shrink-0" />
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.properties.columns.project}</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                        {projectMap.get(p.project_id)?.name ?? "—"}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.properties.columns.ownerBmr}</dt>
                      <dd className="mt-0.5 break-words text-[12.5px] text-muted">
                        {customer ? (
                          <span className="block break-words text-foreground">{customer.full_name}</span>
                        ) : (
                          <span className="block text-subtle">—</span>
                        )}
                        {bmr ? (
                          <Link
                            href={`/bmrs/${bmr.id}`}
                            className="font-mono text-[11px] text-muted hover:text-foreground"
                          >
                            BMR {bmr.bmr_number}
                          </Link>
                        ) : null}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.properties.columns.size}</dt>
                      <dd className="mt-0.5 font-mono text-[12.5px] text-muted">
                        {p.size != null ? `${p.size}${p.size_unit ? ` ${p.size_unit}` : ""}` : "—"}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-subtle">{m.properties.columns.price}</dt>
                      <dd className="mt-0.5 text-[12.5px] font-medium text-foreground">
                        <Money value={p.price} placeholder={m.properties.priceNotStated} />
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-edge-soft pt-2.5">
                    <Link
                      href={`/properties/${p.id}`}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium leading-none text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent btn-transition"
                    >
                      {m.common.open}
                      <Icon name="arrow" className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
    </div>
  );
}
