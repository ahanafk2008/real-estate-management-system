"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { searchPaymentsAction } from "@/app/actions/search";
import { Input, Field, ActionError } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

type Result = {
  payment_id: string;
  receipt_number: string | null;
  bmr_id: string;
  amount: number;
  bmr_number?: string | null;
  customer_name?: string | null;
};

export function PaymentPicker({ initialPaymentId }: { initialPaymentId?: string }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError(null);
    const result = await searchPaymentsAction(query.trim(), { pageSize: 8, refundEligible: true });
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
      {initialPaymentId ? (
        <p className="text-sm text-muted">Payment selected — you can switch below.</p>
      ) : null}
      <form onSubmit={search} className="flex gap-2">
        <Field label="Select payment" className="flex-1">
          <Input
            placeholder="Receipt number, BMR number, or customer name (e.g. RCP-0001, 506, Tasnim Akter)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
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
            <li key={r.payment_id}>
              <button
                type="button"
                onClick={() => router.push(`/financial/refunds/new?payment=${r.payment_id}`)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm hover:bg-surface-muted"
              >
                <span className="min-w-0">
                  <span className="font-semibold text-foreground">{r.receipt_number ?? "Payment"}</span>
                  {r.bmr_number ? (
                    <span className="block truncate text-xs text-muted">
                      BMR {r.bmr_number}
                      {r.customer_name ? ` · ${r.customer_name}` : ""}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-xs text-muted">৳{r.amount.toLocaleString("en-IN")}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : query.trim() && !searching ? (
        <p className="text-xs text-muted">No matching payment.</p>
      ) : null}
    </div>
  );
}