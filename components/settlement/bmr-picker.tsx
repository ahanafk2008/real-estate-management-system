"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { searchLedgerAction } from "@/app/actions/search";
import { Input, Field, ActionError } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function SettlementBmrPicker({ initialBmrNumber }: { initialBmrNumber?: number }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ bmr_id: string; bmr_number: number; remaining: number }[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError(null);
    const result = await searchLedgerAction(query.trim(), { pageSize: 8, bmrStatus: "ACTIVE" });
    if (!result.ok) {
      setSearching(false);
      setError(result.error.message);
      return;
    }
    setResults(result.data);
    setSearching(false);
  }

  return (
    <div className="space-y-3">
      {initialBmrNumber ? (
        <p className="text-sm text-muted">
          BMR <span className="font-semibold text-foreground">#{initialBmrNumber}</span> selected — you can switch below.
        </p>
      ) : null}
      <form onSubmit={search} className="flex gap-2">
        <Field label="Select active BMR" className="flex-1">
          <Input
            placeholder="Enter BMR number (e.g. 506)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            inputMode="numeric"
          />
        </Field>
        <Button type="submit" variant="secondary" className="mt-6" disabled={searching}>
          {searching ? "Searching…" : "Find"}
        </Button>
      </form>
      <ActionError error={error} />
      {results.length > 0 ? (
        <ul className="divide-y divide-edge rounded-md border border-edge">
          {results.map((r) => (
            <li key={r.bmr_id}>
              <button
                type="button"
                onClick={() => router.push(`/financial/settlements/new?bmr=${r.bmr_id}`)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm hover:bg-surface-muted"
              >
                <span className="font-semibold text-foreground">BMR {r.bmr_number}</span>
                <span className="text-xs text-muted">Remaining ৳{r.remaining.toLocaleString("en-IN")}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : query.trim() && !searching ? (
        <p className="text-xs text-muted">No matching active BMR.</p>
      ) : null}
    </div>
  );
}