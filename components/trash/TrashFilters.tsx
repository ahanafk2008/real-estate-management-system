"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";

const ENTITY_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All types" },
  { value: "customers", label: "Customer" },
  { value: "projects", label: "Project" },
  { value: "properties", label: "Property" },
  { value: "customer_documents", label: "Customer Document" },
  { value: "bmr_documents", label: "BMR Document" },
];

export function TrashFilters({ q, type }: { q?: string; type?: string }) {
  const filtered = Boolean(q || type);

  return (
    <form method="get" className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col">
        <label htmlFor="type" className="text-xs font-medium text-muted">Type</label>
        <Select
          id="type"
          name="type"
          defaultValue={type ?? ""}
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
          className="mt-1 w-full min-w-[140px]"
        >
          {ENTITY_FILTERS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col">
        <label htmlFor="q" className="text-xs font-medium text-muted">Search</label>
        <Input
          id="q"
          name="q"
          defaultValue={q}
          placeholder="Name, phone, NID, plot…"
          className="mt-1 w-full min-w-[180px]"
        />
      </div>
      <Button type="submit" size="sm">Apply</Button>
      {filtered ? (
        <Link href="/trash" className="text-xs font-medium text-muted hover:text-foreground">
          Clear filters
        </Link>
      ) : null}
    </form>
  );
}
