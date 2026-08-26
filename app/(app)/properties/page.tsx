import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listProperties, searchProperties } from "@/lib/repositories/property.repository";
import { listBmrPropertiesByProperties, getBmrsByIds } from "@/lib/repositories/bmr.repository";
import { getProjectsByIds } from "@/lib/repositories/project.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader, SearchBar } from "@/components/ui/page-header";
import { Money } from "@/components/ui/money";
import { StatusBadge } from "@/components/ui/badge";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/feedback";
import type { PropertyStatus } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function PropertiesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; page?: string }>;
}) {
  await requireStaff();
  const { q, status, page } = await searchParams;
  const pageNum = Math.max(1, Number(page) || 1);
  const statusFilter: PropertyStatus | undefined =
    status === "AVAILABLE" || status === "BOOKED" || status === "SOLD" ? status : undefined;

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
  const bmrNumberMap = new Map(bmrs.map((b) => [b.id, b.bmr_number]));

  const customerIds = [...new Set(bmrs.map((b) => b.customer_id))];
  const customers = await getCustomersByIds(customerIds);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  const base = `/properties?q=${encodeURIComponent(q ?? "")}&status=${statusFilter ?? ""}`;

  return (
    <div className="space-y-4">
      <PageHeader title="Properties" subtitle="BMRs across all projects" />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBar defaultValue={q} placeholder="Search BMR number…" />
        <div className="flex gap-1 rounded-md border border-edge p-0.5">
          {[
            { label: "All", value: "" },
            { label: "Available", value: "AVAILABLE" },
            { label: "Booked", value: "BOOKED" },
            { label: "Sold", value: "SOLD" },
          ].map((f) => (
            <Link
              key={f.value}
              href={`/properties?q=${encodeURIComponent(q ?? "")}&status=${f.value}`}
              className={
                "rounded px-3 py-1 text-xs font-medium transition-colors " +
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
          <EmptyState title="No properties found" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-edge bg-surface-muted">
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">BMR</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-md:hidden">Customer</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-lg:hidden">Project</th>
                  <th className="px-3 py-2 text-right text-xs font-medium uppercase tracking-wide text-muted">Price</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted max-sm:hidden">Status</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {result.rows.map((p) => {
                  const link = latestByProperty.get(p.id);
                  const bmr = link ? bmrs.find((b) => b.id === link.bmr_id) : undefined;
                  const customer = bmr ? customerMap.get(bmr.customer_id) : undefined;
                  const customerName = customer?.full_name ?? "—";
                  return (
                    <tr key={p.id} className="hover:bg-surface-muted">
                      <td className="px-3 py-2.5">
                        {link ? (
                          <Link href={`/properties/${p.id}`} className="font-medium text-foreground hover:underline">
                            BMR {bmrNumberMap.get(link.bmr_id) ?? "—"}
                          </Link>
                        ) : (
                          "—"
                        )}
                        <p className="text-xs text-muted max-md:block md:hidden">{customerName}</p>
                      </td>
                      <td className="px-3 py-2.5 text-foreground max-md:hidden">{customerName}</td>
                      <td className="px-3 py-2.5 text-muted max-lg:hidden">{projectMap.get(p.project_id)?.name ?? "—"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                        <Money value={p.price} />
                      </td>
                      <td className="px-3 py-2.5 max-sm:hidden">
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Link href={`/properties/${p.id}`} className="text-xs font-medium text-muted hover:text-foreground">
                          Open
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={pageNum} pageSize={PAGE_SIZE} total={result.total} basePath={base} />
      </div>
    </div>
  );
}