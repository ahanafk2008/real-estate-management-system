import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { getProperty } from "@/lib/repositories/property.repository";
import { listBmrPropertiesByProperties, getBmrsByIds } from "@/lib/repositories/bmr.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { PropertyEditButton } from "@/components/property/property-edit-button";
import { PropertyArchiveButton } from "@/components/lifecycle/archive-buttons";
import { GeneratePropertyPdfButton } from "@/components/pdf/generate-pdf-button";
import { formatDate } from "@/utils/format";

export const dynamic = "force-dynamic";

export default async function PropertyDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireStaff();
  const isAdmin = session.profile.role === "ADMIN";
  const { id } = await params;
  const property = await getProperty(id);
  if (!property) notFound();

  const [project, links] = await Promise.all([
    getProject(property.project_id),
    listBmrPropertiesByProperties([id]),
  ]);
  const sorted = links.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const current = sorted.find((l) => l.status === "ACTIVE") ?? sorted[0];
  const bmrs = await getBmrsByIds([...new Set(sorted.map((l) => l.bmr_id))]);
  const bmrMap = new Map(bmrs.map((b) => [b.id, b]));
  const customers = await getCustomersByIds([...new Set(bmrs.map((b) => b.customer_id))]);
  const customerMap = new Map(customers.map((c) => [c.id, c]));

  const info: [string, React.ReactNode][] = [
    ["Project", project?.name ?? "—"],
    ["BMR number", current ? (bmrMap.get(current.bmr_id)?.bmr_number ?? "—") : "—"],
    ["Size", property.size != null ? `${property.size} ${property.size_unit ?? ""}`.trim() : "—"],
    ["Price", <Money key="p" value={property.price} />],
    ["Status", <StatusBadge key="s" status={property.status} />],
    ["Notes", property.notes ?? "—"],
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={current ? `BMR ${bmrMap.get(current.bmr_id)?.bmr_number ?? "—"}` : "Property"}
        subtitle={project?.name}
        backHref="/properties"
        actions={<GeneratePropertyPdfButton propertyId={property.id} />}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader
            title="Property information"
            actions={
              isAdmin ? (
                <div className="flex items-center gap-2">
                  <PropertyEditButton property={property} />
                  {property.status === "AVAILABLE" && !property.deleted_at ? <PropertyArchiveButton propertyId={property.id} /> : null}
                </div>
              ) : null
            }
          />
          <dl className="divide-y divide-edge">
            {info.map(([label, value]) => (
              <div key={label} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                <dt className="text-muted">{label}</dt>
                <dd className="text-right font-medium text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="Current BMR" />
            {current ? (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <Link href={`/bmrs/${current.bmr_id}`} className="text-lg font-semibold text-foreground hover:underline">
                    BMR {bmrMap.get(current.bmr_id)?.bmr_number ?? "—"}
                  </Link>
                  <p className="text-sm text-muted">
                    {customerMap.get(bmrMap.get(current.bmr_id)?.customer_id ?? "")?.full_name ?? "—"}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted">Booking money</p>
                  <p className="font-medium tabular-nums text-foreground">
                    <Money value={current.booking_money_amount} />{" "}
                    <span className="text-xs text-subtle">
                      (received <Money value={current.booking_money_received} />)
                    </span>
                  </p>
                </div>
                <StatusBadge status={current.status} />
              </div>
            ) : (
              <EmptyState title="No current BMR" description="This property is not linked to any BMR." />
            )}
          </Card>

          <Card>
            <CardHeader title="BMR / Ownership History" description="Every BMR that has held this plot" />
            {sorted.length === 0 ? (
              <EmptyState title="No history" />
            ) : (
              <ul className="divide-y divide-edge">
                {sorted.map((l) => {
                  const bmr = bmrMap.get(l.bmr_id);
                  return (
                    <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <div>
                        <Link href={`/bmrs/${l.bmr_id}`} className="font-semibold text-foreground hover:underline">
                          BMR {bmr?.bmr_number ?? "—"}
                        </Link>
                        <p className="text-xs text-muted">
                          Booked {formatDate(l.booking_date)} ·{" "}
                          {customerMap.get(bmr?.customer_id ?? "")?.full_name ?? "—"}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-muted">
                          <Money value={l.booking_money_amount} />
                        </span>
                        <StatusBadge status={l.status} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
