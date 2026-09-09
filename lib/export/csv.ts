import type { ExportColumn, ExportRow } from "@/lib/repositories/export.repository";

/**
 * Minimal CSV serialization for the admin business-data export (RFC 4180
 * quoting). Formatting only: every report passes its explicit business columns
 * and already-joined rows; this module never queries or interprets data.
 * A UTF-8 BOM is prepended so spreadsheet applications detect the encoding.
 */

const UTF8_BOM = "\uFEFF";

function formatCsvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  // JSONB columns are emitted as JSON (no column in the current report set
  // uses them, but the serializer stays total).
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function quoteField(field: string): string {
  if (/[",\r\n]/.test(field)) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

/**
 * Serializes an already-joined report to CSV text (with UTF-8 BOM). Column
 * order and business-friendly headers come from `columns`; values are emitted
 * exactly as the repository mapped them (no reformatting, no recalculation).
 * An empty report still emits its header row, so the file is always
 * spreadsheet-readable.
 */
export function toCsv(columns: readonly ExportColumn[], rows: readonly ExportRow[]): string {
  const lines: string[] = [columns.map((column) => quoteField(column.header)).join(",")];

  for (const row of rows) {
    const values = columns.map((column) => quoteField(formatCsvField(row[column.key])));
    lines.push(values.join(","));
  }

  return UTF8_BOM + lines.join("\r\n") + "\r\n";
}