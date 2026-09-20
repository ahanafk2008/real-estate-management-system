import { requireAdmin, requireCompanyMember } from "@/lib/server/auth";
import {
  createProject,
  getProject,
  getProjectDependencyCounts,
  type ProjectDependencyCounts,
  type ProjectStatus,
  updateProject,
} from "@/lib/repositories/project.repository";
import { requireOneOf, requireOptionalString, requireString, requireUuid } from "@/lib/server/validation";
import { ConflictError, NotFoundError } from "@/lib/server/errors";

const PROJECT_STATUSES: readonly ProjectStatus[] = ["ACTIVE", "ARCHIVED"];

export interface CreateProjectInput {
  name: string;
  location: string;
  status: string;
}

export async function create(input: CreateProjectInput): Promise<string> {
  // Class A (normal operation): any company member may create a project.
  await requireCompanyMember();
  const name = requireString(input.name, "Project name", 200);
  const location = requireOptionalString(input.location, 200);
  const status = requireOneOf(input.status, "Status", PROJECT_STATUSES);
  const project = await createProject({ name, location, status });
  return project.id;
}

export interface UpdateProjectInput {
  id: string;
  name: string;
  location: string;
  status: string;
}

export async function update(input: UpdateProjectInput): Promise<void> {
  // Class A (normal operation): any company member may edit a project.
  await requireCompanyMember();
  const id = requireUuid(input.id, "Project id");
  const existing = await getProject(id);
  if (!existing) throw new NotFoundError("Project not found.");

  const name = requireString(input.name, "Project name", 200);
  const location = requireOptionalString(input.location, 200);
  const status = requireOneOf(input.status, "Status", PROJECT_STATUSES);
  await updateProject(id, { name, location, status });
}

/** Class B (destructive): dependency probing only feeds the ADMIN delete flow. */
export async function getProjectDependencies(id: string): Promise<ProjectDependencyCounts> {
  await requireAdmin();
  return getProjectDependencyCounts(id);
}

/** Class B (destructive): removing a project stays ADMIN-only. */
export async function remove(input: { id: string }): Promise<{ dependencyCounts: ProjectDependencyCounts }> {
  await requireAdmin();
  const id = requireUuid(input.id, "Project id");
  const existing = await getProject(id);
  if (!existing || existing.deleted_at) throw new NotFoundError("Project not found.");
  if (existing.status === "ARCHIVED") throw new ConflictError("Project is already archived.");
  const dependencyCounts = await getProjectDependencyCounts(id);
  if (dependencyCounts.bmrAccounts.active > 0 || dependencyCounts.properties.booked > 0 || dependencyCounts.properties.sold > 0) {
    throw new ConflictError("Project has active BMRs or booked/sold properties. Cannot remove until resolved.");
  }
  return { dependencyCounts };
}
