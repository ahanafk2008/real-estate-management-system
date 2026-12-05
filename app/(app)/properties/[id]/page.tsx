import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { capabilitiesFor } from "@/lib/permissions";
import { getMessages } from "@/lib/i18n/server";
import { getProperty } from "@/lib/repositories/property.repository";
import { listBmrPropertiesByProperties, getBmrsByIds } from "@/lib/repositories/bmr.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/feedback";
import { loadRecordActivity } from "@/lib/activity-loader";
import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { PropertyEditButton } from "@/components/property/property-edit-button";
import { PropertyRemoveButton } from "@/components/lifecycle/remove-button";
import { PropertySketch } from "@/components/property/property-sketch";
import { GeneratePropertyPdfButton } from "@/components/pdf/generate-pdf-button";
import { formatDate } from "@/utils/format";

export const dynamic = "force-dynamic";

export default async function PropertyDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireStaff();
  const caps = capabilitiesFor(session.profile.role);
  const { messages: m } = await getMessages();
  const { id } = await params;
  const property = await getProperty(id);
  if (!property) notFound();

  const [project, links] = await Promise.all([
    getProject(property.project_id),
    listBmrPropertiesByProperties([id]),
  ]);
  const sorted = links.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const current = sorted.find((l) => l.status === "ACTIVE");
  const bmrs = await getBmrsByIds([...new Set(sorted.map((l) => l.bmr_id))]);
  const bmrMap = new Map(bmrs.map((b) => [b.id, b]));
  const customers = await getCustomersByIds([...new Set(bmrs.map((b) => b.customer_id))]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  // Activity: the plot's own events plus its BMR links (booking money,
  // link/unlink, ownership) — 00071 record_activity, company-safe under RLS,
  // with human actor names resolved by the shared loader.
  const activityEntries = await loadRecordActivity("properties", property.id, 100);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<span className="break-words">{project?.name ?? "Inventory"}</span>}
        title={<span className="break-all">Plot {property.plot_number}</span>}
        subtitle={
          <span className="break-words">{`${project?.name ?? "—"} · ${property.size != null ? `${property.size}${property.size_unit ? ` ${property.size_unit}` : ""}` : "—"}`}</span>
        }
        backHref="/properties"
        actions={<GeneratePropertyPdfButton propertyId={property.id} />}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <Card>
            <div className="border-b border-edge-soft bg-surface-muted p-4">
              <PropertySketch
                geometry={property.map_polygon}
                className="h-[180px] w-full text-accent"
              />
            </div>
            <CardHeader title="Property" />
            <dl className="divide-y divide-edge-soft">
              <KV label="Project" value={project?.name ?? "—"} />
              <KV
                label="BMR"
                value={
                  current ? (
                    <Link
                      href={`/bmrs/${current.bmr_id}`}
                      className="font-mono text-[12.8px] text-foreground hover:underline"
                    >
                      BMR {bmrMap.get(current.bmr_id)?.bmr_number ?? "—"}
                    </Link>
                  ) : (
                    "—"
                  )
                }
              />
              <KV
                label="Size"
                value={
                  property.size != null
                    ? `${property.size}${property.size_unit ? ` ${property.size_unit}` : ""}`
                    : "—"
                }
              />
              <KV label="Price" value={<Money value={property.price} placeholder={m.properties.priceNotStated} className="text-[14px] font-medium" />} />
              <KV label="Status" value={<StatusPill status={property.status} />} />
              <KV label="Notes" value={property.notes ?? "—"} />
            </dl>
            {caps.normalOperations || caps.destructiveOperations ? (
              <div className="flex items-center justify-end gap-2 border-t border-edge-soft px-4 py-3">
                {caps.normalOperations ? (
                  <PropertyEditButton property={property} projectName={project?.name ?? null} />
                ) : null}
                {caps.destructiveOperations && property.status === "AVAILABLE" && !property.deleted_at ? (
                  <PropertyRemoveButton propertyId={property.id} />
                ) : null}
              </div>
            ) : null}
          </Card>
        </div>

        <div className="space-y-5 lg:col-span-3">
          <Card>
            <CardHeader title="Current BMR" />
            {current ? (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <Link
                    href={`/bmrs/${current.bmr_id}`}
                    className="font-serif text-[18px] text-foreground hover:underline"
                  >
                    BMR {bmrMap.get(current.bmr_id)?.bmr_number ?? "—"}
                  </Link>
                  <p className="mt-0.5 break-words text-[12.5px] text-muted">
                    {customerMap.get(bmrMap.get(current.bmr_id)?.customer_id ?? "")?.full_name ?? "—"}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">Booking money</p>
                  <p className="mt-0.5">
                    {current.booking_money_amount === null ? (
                      <span className="text-[12.5px] text-subtle">
                        Not allocated to this plot
                        {bmrMap.get(current.bmr_id)?.booking_money_amount != null ? (
                          <>
                            {" "}
                            · account{" "}
                            <Money
                              value={bmrMap.get(current.bmr_id)?.booking_money_amount ?? 0}
                              className="text-[12.5px]"
                              tone="muted"
                            />
                          </>
                        ) : null}
                      </span>
                    ) : (
                      <Money value={current.booking_money_amount} className="text-[14px] font-medium" />
                    )}{" "}
                    <span className="text-[12px] text-muted">
                      (received <Money value={current.booking_money_received} />)
                    </span>
                  </p>
                </div>
                <StatusPill status={current.status} />
              </div>
            ) : (
              <EmptyState title="No current BMR" description="This property is not linked to any BMR." />
            )}
          </Card>

          <Card>
            <CardHeader
              eyebrow="History"
              title="BMR / Ownership History"
              description="Every BMR that has held this plot"
            />
            {sorted.length === 0 ? (
              <EmptyState title="No history" />
            ) : (
              <ul className="divide-y divide-edge-soft">
                {sorted.map((l) => {
                  const bmr = bmrMap.get(l.bmr_id);
                  return (
                    <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                      <div className="min-w-0">
                        <Link href={`/bmrs/${l.bmr_id}`} className="font-serif text-[15px] text-foreground hover:underline">
                          BMR {bmr?.bmr_number ?? "—"}
                        </Link>
                        <p className="mt-0.5 break-words font-mono text-[11px] text-subtle">
                          Booked {formatDate(l.booking_date)} · {customerMap.get(bmr?.customer_id ?? "")?.full_name ?? "—"}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        {l.booking_money_amount === null ? (
                          <span className="font-mono text-[12px] text-subtle">Not allocated</span>
                        ) : (
                          <Money value={l.booking_money_amount} className="text-[12.9px] font-medium" />
                        )}
                        <StatusPill status={l.status} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <ActivityTimeline
        entries={activityEntries}
        title="Activity"
        description="Every recorded action on this plot and its related BMRs"
      />
    </div>
  );
}

function KV({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-[13px] sm:px-5">
      <dt className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">{label}</dt>
      <dd className="min-w-0 break-words text-right text-foreground">{value}</dd>
    </div>
  );
}
