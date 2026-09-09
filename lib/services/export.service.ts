import { requireAdmin } from "@/lib/server/auth";
import { writeAudit } from "@/lib/repositories/audit.repository";
import {
  readBmrSalesReport,
  readCustomersReport,
  readDevChargesReport,
  readInstallmentsReport,
  readPaymentsReport,
  readRefundsReport,
  readRegistrationChargesReport,
  type ExportReport,
} from "@/lib/repositories/export.repository";
import { toCsv } from "@/lib/export/csv";
import { buildZip } from "@/lib/export/zip";

export interface DataExportFile {
  filename: string;
  rowCount: number;
  /** UTF-8 CSV content (BOM-prefixed) of one business report. */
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
 * Generates the admin business-data export: one joined CSV report per business
 * area (customers, sales, installments, payments, development/registration
 * charges, refunds), packaged into a single ZIP archive. ADMIN-only
 * (requireAdmin); the database additionally enforces this through the
 * admin-only RLS SELECT policies on every underlying table and view.
 *
 * Financial figures come straight from stored columns or the trusted
 * v_bmr_ledger view — no application-side recalculations are introduced.
 */
export async function createAdminDataExport(): Promise<DataExportResult> {
  const session = await requireAdmin();
  const now = new Date();

  const reportReaders: readonly (() => Promise<ExportReport>)[] = [
    readCustomersReport,
    readBmrSalesReport,
    readInstallmentsReport,
    readPaymentsReport,
    readDevChargesReport,
    readRegistrationChargesReport,
    readRefundsReport,
  ];

  const files: DataExportFile[] = [];
  const rowCounts: Record<string, number> = {};

  for (const readReport of reportReaders) {
    const report = await readReport();
    const csv = toCsv(report.columns, report.rows);
    files.push({
      filename: report.filename,
      rowCount: report.rows.length,
      bytes: new TextEncoder().encode(csv),
    });
    rowCounts[report.filename] = report.rows.length;
  }

  await writeAudit({
    actorId: session.user.id,
    action: DATA_EXPORT_AUDIT_ACTION,
    entityType: "data_export",
    entityId: session.user.id,
    summary: `Business data export generated (${files.length} reports, ${files.reduce((sum, file) => sum + file.rowCount, 0)} rows)`,
    oldValues: null,
    newValues: { files: rowCounts },
  });

  const archiveName = `rems-business-export-${timestampForFilename(now)}.zip`;
  const archiveBytes = buildZip(files.map((file) => ({ name: file.filename, data: file.bytes })));

  return { archiveName, archiveBytes, files };
}