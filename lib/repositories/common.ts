import { mapError } from "@/lib/server/errors";

export interface PageOptions {
  page?: number;
  pageSize?: number;
}

export interface PageResult<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

const MAX_PAGE_SIZE = 200;

export function normalizePage(options: PageOptions = {}): { page: number; pageSize: number } {
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(options.pageSize ?? 50)));
  return { page, pageSize };
}

export function pageRange(page: number, pageSize: number): { from: number; to: number } {
  return { from: (page - 1) * pageSize, to: page * pageSize - 1 };
}

export function throwOnError(error: unknown): never {
  throw mapError(error);
}

export function matchPattern(query: string): string {
  return `%${query.trim()}%`;
}