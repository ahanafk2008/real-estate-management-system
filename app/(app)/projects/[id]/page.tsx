import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/server/auth";
import { getProject } from "@/lib/repositories/project.repository";
import { listProperties } from "@/lib/repositories/property.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/status-pill";
import { Money } from "@/components/ui/money";
import { EmptyState } from "@/components/ui/feedback";
import { ProjectEditButton } from "@/components/project/project-sheet";
import { ProjectRemoveButton } from "@/components/lifecycle/remove-button";
import { formatDate } from "@/utils/format";
import { capabilitiesFor } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireStaff();
  // Batch 4W: editing is class A (both roles); removal is class B (ADMIN).
  const caps = capabilitiesFor(session.profile.role);
  const { id } = await params;
  const project = await getProject(id);
  if (!project) notFound();

  const props = await listProperties({ projectId: id, pageSize: 200 });

  return (
    <div className="space-y-5">
      <PageHeader
        // Mobile D3: an 80-char unbroken token in the name overflowed 1339px
        // through the header (the shared h1 carries no wrapping of its own).
        // The span keeps the fix in Projects-owned markup — the customer
        // detail page uses the same pattern for the same reason.
        title={<span className="break-words">{project.name}</span>}
        subtitle={
          project.location ? <span className="break-words">{project.location}</span> : undefined
        }
        backHref="/projects"
        actions={
          <div className="flex items-center gap-2">
            <StatusPill status={project.status} />
            {caps.destructiveOperations && !project.deleted_at && project.status === "ACTIVE" ? (
              <ProjectRemoveButton projectId={project.id} name={project.name} />
            ) : null}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader
            title="Project information"
            // Batch 4W: editing a project is a class-A normal operation.
            actions={<ProjectEditButton project={project} />}
          />
          <dl className="divide-y divide-edge">
            {/* Mobile D3: value cells carry min-w-0 + break-words so long
                names/locations wrap inside the flex row instead of forcing it
                past the viewport (customer detail dl pattern). The Status cell
                renders a fixed pill and is intentionally unchanged. */}
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">{labelOrName("Name")}</dt>
              <dd className="min-w-0 break-words text-right font-medium text-foreground">
                {project.name}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Location</dt>
              <dd className="min-w-0 break-words text-right font-medium text-foreground">
                {project.location ?? "—"}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Status</dt>
              <dd className="text-right">
                <StatusPill status={project.status} />
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Created</dt>
              <dd className="min-w-0 break-words text-right font-medium text-foreground">
                {formatDate(project.created_at)}
              </dd>
            </div>
          </dl>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title={`Plots (${props.total})`} />
          {props.rows.length === 0 ? (
            <EmptyState title="No plots yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-edge bg-surface-muted">
                    <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">Plot</th>
                    <th className="px-3 py-2 text-right text-xs font-medium uppercase tracking-wide text-muted">Price</th>
                    <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted">Status</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-edge">
                  {props.rows.map((p) => (
                    <tr key={p.id} className="hover:bg-surface-muted">
                      <td className="px-3 py-2.5 font-medium text-foreground">{p.plot_number}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                        <Money value={p.price} />
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusPill status={p.status} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Link href={`/properties/${p.id}`} className="text-xs font-medium text-muted hover:text-foreground">
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function labelOrName(s: string) {
  return s;
}
