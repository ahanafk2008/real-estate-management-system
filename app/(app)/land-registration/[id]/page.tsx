import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import {
  getLandRegistration,
  getLandRegistrationPlots,
} from "@/lib/repositories/landRegistration.repository";
import { getBmr, getBmrPropertiesByIds, listBmrProperties } from "@/lib/repositories/bmr.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { loadRecordActivity } from "@/lib/activity-loader";
import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/layout/icons";
import { formatDate, formatDateTime, formatFileSize, titleCase } from "@/utils/format";
import { AttachDeedButton } from "@/components/land-registration/attach-deed";

export const dynamic = "force-dynamic";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm sm:px-5">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="text-right font-medium text-foreground">{children}</dd>
    </div>
  );
}

export default async function LandRegistrationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff();
  const { id } = await params;

  const registration = await getLandRegistration(id);
  if (!registration) notFound();

  const bmr = await getBmr(registration.bmr_id);
  const [customer, links, registrars, project] = await Promise.all([
    bmr ? getCustomer(bmr.customer_id) : Promise.resolve(null),
    listBmrProperties(registration.bmr_id),
    getProfilesByIds([registration.registered_by]),
    bmr ? getProject(bmr.project_id) : Promise.resolve(null),
  ]);
  const properties = await getPropertiesByIds(links.map((l) => l.property_id));
  const registrar = registrars[0];
  const downloadHref = `/api/land-registrations/documents/download?id=${registration.id}`;

  // Per-plot land identifiers (00055): one row per plot covered by the
  // combined registration, resolved back to the actual property for display.
  const identifierRows = await getLandRegistrationPlots(registration.id);
  const identifierLinks = await getBmrPropertiesByIds(identifierRows.map((p) => p.bmr_property_id));
  const propertyById = new Map(properties.map((p) => [p.id, p]));
  const identifiers = identifierRows.map((row) => {
    const link = identifierLinks.find((l) => l.id === row.bmr_property_id);
    const property = link ? propertyById.get(link.property_id) : undefined;
    return {
      id: row.id,
      plotNumber: property?.plot_number ?? "—",
      propertyId: property?.id ?? null,
      mouza: row.mouza,
      khatian: row.khatian,
      dag: row.dag_number,
    };
  });

  // Activity: the registration's own events plus its per-plot land
  // identifiers and its BMR — 00071 record_activity, company-safe under RLS,
  // with human actor names resolved by the shared loader.
  const activityEntries = await loadRecordActivity("land_registrations", registration.id, 100);

  return (
    <div className="space-y-4">
      <PageHeader
        backHref="/land-registration"
        eyebrow="Land Registration"
        title={registration.deed_number}
        subtitle={`Registered ${formatDate(registration.registration_date)}`}
        actions={
          <>
            {registration.document_storage_key ? (
              <Link
                href={downloadHref}
                className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-edge bg-surface px-3.5 text-[12.8px] font-medium text-foreground hover:bg-surface-muted"
              >
                <Icon name="doc" className="h-3.5 w-3.5" />
                View deed
              </Link>
            ) : null}
            <AttachDeedButton registrationId={registration.id} hasDocument={!!registration.document_storage_key} />
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Main column: the legal registration record itself */}
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader
              eyebrow="Land Registration"
              title="Registration"
              description={`Legal deed ${registration.deed_number}, registered on ${formatDate(registration.registration_date)}.`}
            />
            <dl className="divide-y divide-edge-soft">
              <Row label="Deed number">
                <span className="font-mono text-[13px]">{registration.deed_number}</span>
              </Row>
              <Row label="Registration date">{formatDate(registration.registration_date)}</Row>
              <Row label="Registered by">{registrar?.full_name ?? "—"}</Row>
              <Row label="Recorded">
                <span className="font-normal">
                  {formatDateTime(registration.created_at)}
                  {registration.updated_at !== registration.created_at ? (
                    <span className="block text-xs text-muted">Updated {formatDateTime(registration.updated_at)}</span>
                  ) : null}
                </span>
              </Row>
              {registration.notes ? (
                <Row label="Notes">
                  <span className="max-w-[320px] font-normal">{registration.notes}</span>
                </Row>
              ) : null}
            </dl>
          </Card>

          <Card>
            <CardHeader eyebrow="Land Registration" title="Parties" description="Buyer and seller named on the deed." />
            <dl className="divide-y divide-edge-soft">
              <Row label="Purchaser">{registration.purchaser_name}</Row>
              <Row label="Seller">{registration.seller_name}</Row>
            </dl>
          </Card>

          <Card>
            <CardHeader
              eyebrow="Land Registration"
              title="Property"
              description="Plot covered by this registration and its project."
            />
            <dl className="divide-y divide-edge-soft">
              <Row label="Plot">
                {properties.length === 0 ? (
                  <span className="font-normal text-muted">—</span>
                ) : (
                  properties.map((p, i) => (
                    <span key={p.id}>
                      {i > 0 ? ", " : null}
                      <Link href={`/properties/${p.id}`} className="hover:underline">
                        Plot {p.plot_number}
                      </Link>
                    </span>
                  ))
                )}
              </Row>
              <Row label="Plot size">
                {registration.plot_size.toLocaleString("en-IN")}{" "}
                <span className="font-normal text-subtle">{titleCase(registration.plot_size_unit)}</span>
              </Row>
              <Row label="Project">
                {project ? (
                  <Link href={`/projects/${project.id}`} className="hover:underline">
                    {project.name}
                  </Link>
                ) : (
                  <span className="font-normal text-muted">—</span>
                )}
              </Row>
            </dl>
          </Card>

          <Card>
            <CardHeader
              eyebrow="Land Registration"
              title="Land identifiers"
              description="Per-plot Mouza, Khatian and Dag covered by this deed."
            />
            {identifiers.length === 0 ? (
              <div className="px-4 py-3.5 text-sm text-muted sm:px-5">
                No per-plot land identifiers recorded.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge-soft text-left text-xs text-muted">
                      <th className="px-4 py-2 font-medium sm:px-5">Plot</th>
                      <th className="px-4 py-2 font-medium sm:px-5">Mouza</th>
                      <th className="px-4 py-2 font-medium sm:px-5">Khatian</th>
                      <th className="px-4 py-2 font-medium sm:px-5">Dag number</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-edge-soft">
                    {identifiers.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 sm:px-5">
                          {r.propertyId ? (
                            <Link href={`/properties/${r.propertyId}`} className="font-medium text-foreground hover:underline">
                              {r.plotNumber}
                            </Link>
                          ) : (
                            <span className="font-medium text-foreground">{r.plotNumber}</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-foreground sm:px-5">{r.mouza}</td>
                        <td className="px-4 py-2.5 text-foreground sm:px-5">{r.khatian}</td>
                        <td className="px-4 py-2.5 text-foreground sm:px-5">{r.dag}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        {/* Side rail: related records, clearly secondary to the deed itself */}
        <div className="space-y-4">
          <Card>
            <CardHeader title="Related BMR" description="The BMR account this deed was recorded against." />
            <div className="px-4 py-3.5 sm:px-5">
              {bmr ? (
                <>
                  <Link href={`/bmrs/${bmr.id}`} className="font-serif text-[17px] text-foreground hover:underline">
                    BMR {bmr.bmr_number}
                  </Link>
                  <p className="mt-0.5 text-[13px] text-muted">{customer?.full_name ?? "—"}</p>
                  <p className="mt-2 text-xs text-subtle">
                    BMR status: <span className="text-muted">{titleCase(bmr.status)}</span>
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted">—</p>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Deed Document"
              actions={
                registration.document_storage_key ? (
                  <Link href={downloadHref} className="text-[12.8px] font-medium text-foreground hover:underline">
                    View deed
                  </Link>
                ) : null
              }
            />
            <div className="px-4 py-3.5 sm:px-5">
              {registration.document_storage_key ? (
                <div className="flex items-start gap-2.5">
                  <Icon name="doc" className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                  <div className="min-w-0">
                    <p className="break-all text-[13px] font-medium text-foreground">
                      {registration.document_file_name ?? "Deed file"}
                    </p>
                    {registration.document_file_size != null ? (
                      <p className="text-xs text-muted">
                        {formatFileSize(registration.document_file_size)} ·{" "}
                        {(registration.document_mime_type ?? "application/pdf").includes("pdf") ? "PDF" : registration.document_mime_type}
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">No deed file attached.</p>
              )}
            </div>
          </Card>
        </div>
      </div>

      <ActivityTimeline
        entries={activityEntries}
        title="Activity"
        description="Every recorded action on this land registration and its related records"
      />
    </div>
  );
}
