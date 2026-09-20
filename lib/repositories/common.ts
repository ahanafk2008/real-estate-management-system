import { mapError } from "@/lib/server/errors";

export interface PageOptions {
  page?: number;
  pageSize?: number;
  sort?: string;
  sortDir?: "asc" | "desc";
}

export interface PageResult<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

const MAX_PAGE_SIZE = 200;

export function normalizePage(options: PageOptions = {}): { page: number; pageSize: number; sort?: string; sortDir?: "asc" | "desc" } {
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(options.pageSize ?? 50)));
  const sort = options.sort;
  const sortDir = options.sortDir === "desc" ? "desc" : "asc";
  return { page, pageSize, sort, sortDir };
}

export function pageRange(page: number, pageSize: number): { from: number; to: number } {
  return { from: (page - 1) * pageSize, to: page * pageSize - 1 };
}

/**
 * Clamp a requested page against the actual (already-filtered) total. PostgREST
 * rejects a Range header whose offset is past the row count with PGRST103 /
 * HTTP 416 ("Requested range not satisfiable"), so a page beyond the last one
 * must be narrowed down to the final page before a `.range()` is issued.
 */
export function clampPageToTotal(page: number, total: number, pageSize: number): number {
  const maxPage = Math.max(1, Math.ceil(total / pageSize));
  return Math.min(page, maxPage);
}

export function throwOnError(error: unknown): never {
  throw mapError(error);
}

export function matchPattern(query: string): string {
  return `%${query.trim()}%`;
}