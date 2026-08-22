import { requireAdmin } from "@/lib/server/auth";
import {
  archiveProject,
  createProject,
  getProject,
  updateProject,
  type ProjectStatus,
} from "@/lib/repositories/project.repository";
import { writeAudit } from "@/lib/repositories/audit.repository";
import { addDeletedRecord } from "@/lib/repositories/trash.repository";
import { requireOneOf, requireOptionalString, requireString, requireUuid } from "@/lib/server/validation";
import { NotFoundError } from "@/lib/server/errors";

const PROJECT_STATUSES: readonly ProjectStatus[] = ["ACTIVE", "ARCHIVED"];

export interface CreateProjectInput {
  name: string;
  location: string;
  status: string;
}

export async function create(input: CreateProjectInput): Promise<string> {
  await requireAdmin();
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
  await requireAdmin();
  const id = requireUuid(input.id, "Project id");
  const existing = await getProject(id);
  if (!existing) throw new NotFoundError("Project not found.");

  const name = requireString(input.name, "Project name", 200);
  const location = requireOptionalString(input.location, 200);
  const status = requireOneOf(input.status, "Status", PROJECT_STATUSES);
  await updateProject(id, { name, location, status });
}

export async function archive(input: { id: string }): Promise<void> {
  const session = await requireAdmin();
  const id = requireUuid(input.id, "Project id");
  const existing = await getProject(id);
  if (!existing || existing.deleted_at) throw new NotFoundError("Project not found.");
  if (existing.status === "ARCHIVED") return;
  const archived = await archiveProject(id);
  await addDeletedRecord({
    entityType: "projects",
    entityId: id,
    restorePayload: existing,
    deletedBy: session.user.id,
  });
  await writeAudit({
    actorId: session.user.id,
    action: "ARCHIVE",
    entityType: "projects",
    entityId: id,
    summary: `project ${existing.name} archived`,
    oldValues: existing,
    newValues: archived,
  });
}
