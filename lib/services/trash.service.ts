import { requireAdmin } from "@/lib/server/auth";
import { requireUuid } from "@/lib/server/validation";
import { NotFoundError } from "@/lib/server/errors";
import {
  getDeletedRecord,
  restoreDeletedRecord,
  purgeDeletedRecord,
  type DeletedRecordRow,
} from "@/lib/repositories/trash.repository";
import { writeAudit } from "@/lib/repositories/audit.repository";

/**
 * Restores a soft-deleted record to its previous state. Only an active ADMIN may
 * perform a restore; the database additionally enforces this through the
 * admin-only RLS policies on every operational table.
 */
export async function restoreDeleted(recordId: string): Promise<DeletedRecordRow> {
  const session = await requireAdmin();
  const id = requireUuid(recordId, "Trash record id");
  const record = await getDeletedRecord(id);
  if (!record) throw new NotFoundError("Trash record not found.");

  await restoreDeletedRecord(record);
  await writeAudit({
    actorId: session.user.id,
    action: "RESTORE",
    entityType: record.entity_type,
    entityId: record.entity_id,
    summary: `restored ${record.entity_type} record ${record.entity_id}`,
    oldValues: record.restore_payload,
    newValues: null,
  });
  return record;
}

/**
 * Permanently removes a trashed record (hard DELETE of the source row + clears
 * the trash entry). Only an active ADMIN may purge. The hard DELETE is rejected
 * by the schema whenever the record still has dependents (ON DELETE RESTRICT
 * foreign keys, or the financial history no-delete triggers), so money and
 * identity graphs can never be orphaned.
 */
export async function purgeDeleted(recordId: string): Promise<DeletedRecordRow> {
  const session = await requireAdmin();
  const id = requireUuid(recordId, "Trash record id");
  const record = await getDeletedRecord(id);
  if (!record) throw new NotFoundError("Trash record not found.");

  await purgeDeletedRecord(record);
  await writeAudit({
    actorId: session.user.id,
    action: "PURGE",
    entityType: record.entity_type,
    entityId: record.entity_id,
    summary: `permanently deleted ${record.entity_type} record ${record.entity_id}`,
    oldValues: record.restore_payload,
    newValues: null,
  });
  return record;
}
