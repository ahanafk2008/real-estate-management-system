import { requireStaff } from "@/lib/server/auth";
import { listProjects } from "@/lib/repositories/project.repository";
import { PageHeader } from "@/components/ui/page-header";
import PropertyForm from "./PropertyForm";

export const dynamic = "force-dynamic";

export default async function NewPropertyPage() {
  await requireStaff();
  const projects = await listProjects({ status: "ACTIVE" });

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="New Property" subtitle="Add a plot to a project" backHref="/properties" />
      <div className="rounded-lg border border-edge bg-surface p-5">
        <PropertyForm projects={projects} />
      </div>
    </div>
  );
}