"use client";

import { Select } from "@/components/ui/input";

/**
 * Settlement status filter (Active / Cancelled).
 *
 * A normal GET form targeting /financial/settlements, so the Server Component
 * page reads `?status=` (and `?q=`) from the search params on submit. The
 * onChange lives here because event handlers cannot cross the Server → Client
 * Component boundary. Mirrors the GET-form filter pattern in
 * components/trash/TrashFilters.tsx.
 */
export function SettlementStatusFilter({
  status,
  q,
}: {
  status: string;
  q?: string;
}) {
  return (
    <form
      method="get"
      action="/financial/settlements"
      className="contents"
      aria-label="Filter settlements by status"
    >
      {q ? <input type="hidden" name="q" value={q} /> : null}
      <Select
        name="status"
        defaultValue={status}
        aria-label="Settlement status"
        className="w-full min-w-[190px] sm:w-auto"
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        <option value="active">Active settlements</option>
        <option value="cancelled">Cancelled settlements</option>
      </Select>
      <noscript>
        <button type="submit" className="text-[13px] font-medium text-accent hover:underline">
          Apply
        </button>
      </noscript>
    </form>
  );
}
