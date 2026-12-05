import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listProjects } from "@/lib/repositories/project.repository";
import { listProperties } from "@/lib/repositories/property.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/feedback";
import { ProjectCreateButton, ProjectEditButton } from "@/components/project/project-sheet";
import { ProjectRemoveButton } from "@/components/lifecycle/remove-button";
import { buttonVariants } from "@/components/ui/button-styles";
import { capabilitiesFor } from "@/lib/permissions";
import { cn } from "@/utils/format";

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const { profile } = await requireStaff();
  // Batch 4W: creating/editing projects are class-A normal operations (both
  // roles); removing a project is class B and stays on the destructive
  // capability. Both come from the shared permissions module.
  const caps = capabilitiesFor(profile.role);
  const [projects, allProps] = await Promise.all([
    listProjects(),
    listProperties({ pageSize: 200 }),
  ]);

  const counts = new Map<string, { total: number; available: number; booked: number; sold: number }>();
  for (const p of allProps.rows) {
    const c = counts.get(p.project_id) ?? { total: 0, available: 0, booked: 0, sold: 0 };
    c.total++;
    if (p.status === "AVAILABLE") c.available++;
    if (p.status === "BOOKED") c.booked++;
    if (p.status === "SOLD") c.sold++;
    counts.set(p.project_id, c);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Projects"
        subtitle={`${projects.length} project${projects.length === 1 ? "" : "s"}`}
        // Batch 4W: creating and editing projects are class-A normal
        // operations; removal stays ADMIN-only.
        actions={<ProjectCreateButton />}
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {projects.length === 0 ? (
          <EmptyState title="No projects" />
        ) : (
          projects.map((p) => {
            const c = counts.get(p.id) ?? { total: 0, available: 0, booked: 0, sold: 0 };
            return (
              <Card key={p.id}>
                <CardHeader
                  title={p.name}
                  // Mobile D3: the shared CardHeader description slot has no
                  // wrapping of its own, so an unbroken location token forced
                  // the card's min-w-0 container 432px wide at 320px. The
                  // break-words span keeps the fix inside Projects-owned
                  // markup — the shared Card primitive is untouched.
                  description={
                    p.location ? <span className="break-words">{p.location}</span> : undefined
                  }
                  actions={<StatusPill status={p.status} />}
                />
                <div className="grid grid-cols-2 gap-3 px-4 py-3 text-sm sm:grid-cols-4">
                  <div>
                    <p className="text-xs text-muted">Plots</p>
                    <p className="font-semibold text-foreground">{c.total}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Available</p>
                    <p className="font-semibold text-info">{c.available}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Booked</p>
                    <p className="font-semibold text-warning">{c.booked}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Sold</p>
                    <p className="font-semibold text-success">{c.sold}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge px-4 py-2.5">
                  {/* Mobile D4: the Meridian 44px bar below sm; sm:min-h-0
                      restores the exact desktop 32px density (persistent card
                      representation, same reset as the New Customer CTA). */}
                  <Link
                    href={`/projects/${p.id}`}
                    className={cn(buttonVariants("secondary", "sm"), "min-h-11 sm:min-h-0")}
                  >
                    Open
                  </Link>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/properties?status=AVAILABLE`}
                      className={cn(buttonVariants("ghost", "sm"), "min-h-11 sm:min-h-0")}
                    >
                      View plots
                    </Link>
                    <ProjectEditButton project={p} />
                    {caps.destructiveOperations && p.status === "ACTIVE" ? <ProjectRemoveButton projectId={p.id} name={p.name} /> : null}
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
