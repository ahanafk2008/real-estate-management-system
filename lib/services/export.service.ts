import { requireAdmin } from "@/lib/server/auth";
import { writeAudit } from "@/lib/repositories/audit.repository";
import { EXPORT_TABLES, readAllRowsForExport } from "@/lib/repositories/export.repository";
import { toCsv } from "@/lib/export/csv";
import { buildZip } from "@/lib/export/zip";

export interface DataExportFile {
  filename: string;
  rowCount: number;
  /** UTF-8 CSV content (BOM-prefixed), as stored in the database. */
  bytes: Uint8Array;
}

export interface DataExportResult {
  archiveName: string;
  archiveBytes: Uint8Array;
  files: DataExportFile[];
}

/** Audit event name for the data-export action (see Audit Logs). */
export const DATA_EXPORT_AUDIT_ACTION = "DATA_EXPORT_CREATED";

function timestampForFilename(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/**
 * Generates the admin data export: one CSV per business table, packaged into a
 * single ZIP archive. ADMIN-only (requireAdmin); the database additionally
 * enforces this through the admin-only RLS SELECT policies on every table.
 *
 * Financial amounts are exported exactly as stored — no application-side
 * calculations are introduced.
 */
export async function createAdminDataExport(): Promise<DataExportResult> {
  const session = await requireAdmin();
  const now = new Date();

  const files: DataExportFile[] = [];
  const rowCounts: Record<string, number> = {};

  for (const tableName of EXPORT_TABLES) {
    const rows = await readAllRowsForExport(tableName);
    const csv = toCsv(rows);
    const bytes = new TextEncoder().encode(csv);
    files.push({ filename: `${tableName}.csv`, rowCount: rows.length, bytes });
    rowCounts[tableName] = rows.length;
  }

  await writeAudit({
    actorId: session.user.id,
    action: DATA_EXPORT_AUDIT_ACTION,
    entityType: "data_export",
    entityId: session.user.id,
    summary: `Data export archive generated (${EXPORT_TABLES.length} tables, ${files.reduce((sum, file) => sum + file.rowCount, 0)} rows)`,
    oldValues: null,
    newValues: { files: rowCounts },
  });

  const archiveName = `rems-data-export-${timestampForFilename(now)}.zip`;
  const archiveBytes = buildZip(files.map((file) => ({ name: file.filename, data: file.bytes })));

  return { archiveName, archiveBytes, files };
}