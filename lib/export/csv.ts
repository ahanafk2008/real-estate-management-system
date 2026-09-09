import type { ExportRow } from "@/lib/repositories/export.repository";

/**
 * Minimal CSV serialization for the admin data export (RFC 4180 quoting).
 *
 * Column order is derived from the first row's keys, so values are emitted
 * exactly as stored in the database (no reformatting, no recalculation).
 * A UTF-8 BOM is prepended so spreadsheet applications detect the encoding.
 */

const UTF8_BOM = "\uFEFF";

function formatCsvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  // JSONB columns (for example properties.map_polygon) are stored as JSON.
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
 * Serializes rows to CSV text (with UTF-8 BOM). An empty result set produces
 * a BOM-only file — there is no reliable column shape for an empty table via
 * `select("*")`, and every table in the export set has at least one row in a
 * healthy deployment.
 */
export function toCsv(rows: readonly ExportRow[]): string {
  if (rows.length === 0) return UTF8_BOM;

  const headers = Object.keys(rows[0]);
  const lines: string[] = [headers.map(quoteField).join(",")];

  for (const row of rows) {
    const values = headers.map((key) => quoteField(formatCsvField(row[key])));
    lines.push(values.join(","));
  }

  return UTF8_BOM + lines.join("\r\n") + "\r\n";
}