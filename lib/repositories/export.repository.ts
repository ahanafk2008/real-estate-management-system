import { createClient } from "@/lib/supabase/server";
import { throwOnError } from "./common";

/**
 * Row shape used by the data export pipeline. CSV serialization and ZIP
 * packaging only ever treat rows as key/value objects, which keeps the export
 * "as stored" — values are never interpreted, reformatted, or recalculated.
 */
export type ExportRow = Record<string, unknown>;

/**
 * Business tables included in the admin data export (v1).
 *
 * Deliberately excludes auth.users, profiles, sessions, and any other
 * authentication/security data — the export is backups-and-reporting only.
 * Each table has an `id` column, which the paginated reader orders by.
 */
export const EXPORT_TABLES = [
  "customers",
  "bmr_accounts",
  "properties",
  "payments",
  "installments",
  "development_charges",
  "registration_charges",
  "refunds",
] as const;

export type ExportTableName = (typeof EXPORT_TABLES)[number];

/** Rows fetched per page; keeps requests well under any PostgREST row cap. */
const PAGE_SIZE = 1000;
const MAX_PAGES = 500;

/**
 * Reads every row of one export table, ordered by id for stability, using the
 * same server-side Supabase client and RLS gating as every other read in the
 * application. Paginated so large tables are exported completely.
 */
export async function readAllRowsForExport(tableName: ExportTableName): Promise<ExportRow[]> {
  const supabase = await createClient();
  const rows: ExportRow[] = [];

  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase.from(tableName).select("*").order("id").range(from, to);
    if (error) throwOnError(error);
    const pageRows = data as ExportRow[] | null;
    if (!pageRows || pageRows.length === 0) break;
    rows.push(...pageRows);
    if (pageRows.length < PAGE_SIZE) break;
  }

  return rows;
}