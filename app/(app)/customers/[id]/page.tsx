import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { listLedger } from "@/lib/repositories/ledger.repository";
import { getProjectsByIds } from "@/lib/repositories/project.repository";
import { listCustomerDocuments } from "@/lib/repositories/document.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/feedback";
import { CustomerEditButton } from "@/components/customer/customer-edit-button";
import { CustomerDocumentButton } from "@/components/customer/customer-document-button";
import { CustomerRemoveButton, DocumentRemoveButton } from "@/components/lifecycle/remove-button";
import { loadRecordActivity } from "@/lib/activity-loader";
import { capabilitiesFor } from "@/lib/permissions";
import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { formatDate, titleCase } from "@/utils/format";

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireStaff();
  const caps = capabilitiesFor(session.profile.role);
  const { id } = await params;
  const [customer, bmrResult, documents] = await Promise.all([
    getCustomer(id),
    listLedger({ customerId: id, pageSize: 200 }),
    listCustomerDocuments(id),
  ]);
  if (!customer) notFound();

  // Activity: the customer's timeline (00071 record_activity — company-safe
  // under the caller's RLS) with human actor names.
  const activityEntries = await loadRecordActivity("customers", customer.id, 100);

  const projects = await getProjectsByIds([...new Set(bmrResult.rows.map((r) => r.project_id))]);
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const uploaders = await getProfilesByIds(documents.map((d) => d.uploaded_by));
  const uploaderMap = new Map(uploaders.map((u) => [u.id, u]));

  const details: [string, React.ReactNode][] = [
    ["NID", customer.nid ?? "—"],
    ["Email", customer.email ?? "—"],
    ["Father", customer.father_name ?? "—"],
    ["Mother", customer.mother_name ?? "—"],
    ["Date of birth", customer.date_of_birth ? formatDate(customer.date_of_birth) : "—"],
    ["Address", customer.address ?? "—"],
    ["Profession", customer.profession ?? "—"],
    ["Created", formatDate(customer.created_at)],
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="break-words">{customer.full_name}</span>}
        subtitle={customer.phones.find((p) => p.is_primary)?.phone_number ?? "—"}
        backHref="/customers"
        actions={
          <div className="flex items-center gap-2">
            <StatusPill status={customer.status} />
            {caps.destructiveOperations && !customer.deleted_at && customer.status === "ACTIVE" ? (
              <CustomerRemoveButton customerId={customer.id} name={customer.full_name} />
            ) : null}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader
            title="Customer information"
            actions={caps.normalOperations ? <CustomerEditButton customer={customer} /> : null}
          />
          <dl className="divide-y divide-edge">
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="shrink-0 text-muted">Phone</dt>
              <dd className="min-w-0 flex-1 text-right font-medium text-foreground">
                {customer.phones.length === 0 ? (
                  <span className="text-muted">No phone numbers</span>
                ) : (
                  <ul className="space-y-2">
                    {customer.phones.map((phone, index) => (
                      <li
                        key={phone.id}
                        className="rounded-[10px] border border-edge-soft bg-surface-muted px-3 py-2 text-left"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
                            Phone {index + 1}
                          </span>
                          {phone.is_primary ? (
                            <span className="rounded-full border border-accent/40 bg-accent-wash px-2 py-0.5 text-[11px] font-medium text-accent">
                              Primary
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 break-all font-medium text-foreground">{phone.phone_number}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
            {details.map(([label, value]) => (
              <div key={label} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                <dt className="text-muted">{label}</dt>
                <dd className="min-w-0 break-words text-right font-medium text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader
              title={`BMR accounts (${bmrResult.rows.length})`}
              actions={
                caps.normalOperations ? (
                  <Link href={`/bmrs/new?customer=${customer.id}`} className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline-offset-2 hover:underline sm:min-h-0">
                    New BMR
                  </Link>
                ) : null
              }
            />
            {bmrResult.rows.length === 0 ? (
              <EmptyState title="No BMR accounts" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge bg-surface-muted text-left text-xs uppercase tracking-wide text-muted">
                      <th className="px-3 py-2">BMR</th>
                      <th className="px-3 py-2 max-md:hidden">Project</th>
                      <th className="px-3 py-2 text-right">Remaining</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-edge">
                    {bmrResult.rows.map((r) => (
                      <tr key={r.bmr_id} className="hover:bg-surface-muted">
                        <td className="px-3 py-2.5">
                          <Link href={`/bmrs/${r.bmr_id}`} className="font-semibold text-foreground hover:underline">
                            BMR {r.bmr_number}
                          </Link>
                        </td>
                        <td className="px-3 py-2.5 text-muted max-md:hidden">
                          {projectMap.get(r.project_id)?.name ?? "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-medium tabular-nums text-foreground">
                          <Money value={r.remaining} />
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusPill status={r.bmr_status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Documents"
              description="Current versions"
              actions={caps.administration ? <CustomerDocumentButton customerId={customer.id} /> : null}
            />
            {documents.length === 0 ? (
              <EmptyState title="No documents" />
            ) : (
              <ul className="divide-y divide-edge">
                {documents.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{d.original_filename}</p>
                      <p className="text-xs text-muted">
                        {titleCase(d.document_type)} · v{d.version} · {uploaderMap.get(d.uploaded_by)?.full_name ?? "—"} ·{" "}
                        {formatDate(d.created_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <a
                        href={`/api/documents/download?type=customer&id=${d.id}`}
                        className="inline-flex min-h-11 items-center text-xs font-medium text-muted hover:text-foreground sm:min-h-0"
                      >
                        Download
                      </a>
                      {caps.administration ? <DocumentRemoveButton kind="customer" documentId={d.id} /> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <ActivityTimeline
        entries={activityEntries}
        title="Activity"
        description="Every recorded action on this customer and their related records"
      />
    </div>
  );
}
