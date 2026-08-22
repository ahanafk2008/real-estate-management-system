import { requireAdmin } from "@/lib/server/auth";
import { writeAudit } from "@/lib/repositories/audit.repository";
import { addDeletedRecord } from "@/lib/repositories/trash.repository";
import { archiveProperty, getProperty, propertyHasBmrLinks, updateProperty, type UpdatePropertyParams } from "@/lib/repositories/property.repository";
import { requireOptionalString, requireUuid } from "@/lib/server/validation";
import { ConflictError, NotFoundError } from "@/lib/server/errors";

export interface UpdatePropertyInput {
  id: string;
  size: string;
  sizeUnit: string;
  price: string;
  notes: string;
}

export async function update(input: UpdatePropertyInput): Promise<void> {
  await requireAdmin();
  const id = requireUuid(input.id, "Property id");
  const existing = await getProperty(id);
  if (!existing) throw new NotFoundError("Property not found.");

  const size = input.size === "" ? null : Number(input.size);
  if (size !== null && (Number.isNaN(size) || size < 0)) {
    throw new Error("Size must be a non-negative number.");
  }
  const price = Number(input.price);
  if (Number.isNaN(price) || price < 0) {
    throw new Error("Price must be a non-negative amount.");
  }

  const params: UpdatePropertyParams = {
    size,
    sizeUnit: requireOptionalString(input.sizeUnit, 50),
    price,
    notes: requireOptionalString(input.notes, 1000),
  };
  await updateProperty(id, params);
}

export async function archive(input: { id: string }): Promise<void> {
  const session = await requireAdmin();
  const id = requireUuid(input.id, "Property id");
  const existing = await getProperty(id);
  if (!existing || existing.deleted_at) throw new NotFoundError("Property not found.");
  if (existing.status !== "AVAILABLE") throw new ConflictError("Only AVAILABLE properties can be archived.");
  if (await propertyHasBmrLinks(id)) throw new ConflictError("Property has BMR history and cannot be archived.");
  const archived = await archiveProperty(id, session.user.id);
  await addDeletedRecord({ entityType: "properties", entityId: id, restorePayload: existing, deletedBy: session.user.id });
  await writeAudit({
    actorId: session.user.id,
    action: "ARCHIVE",
    entityType: "properties",
    entityId: id,
    summary: `property ${existing.plot_number} archived`,
    oldValues: existing,
    newValues: archived,
  });
}
