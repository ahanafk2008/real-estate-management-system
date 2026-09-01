"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { bmrLinkPlotAction, bmrSearchLinkablePropertiesAction } from "@/app/actions/bmr";
import type { BmrLinkableProperty } from "@/lib/repositories/property.repository";
import type { ActionResult } from "@/lib/server/errors";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, Field, ActionError } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/status-pill";
import { LoadingState } from "@/components/ui/feedback";
import { cn, formatTaka } from "@/utils/format";

const MAX_RESULTS_SHOWN = 50;

export function LinkPropertyDialog({
  bmrId,
  open,
  onClose,
}: {
  bmrId: string;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchSeq = useRef(0);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<BmrLinkableProperty[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [bookingDate, setBookingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bookingMoneyAmount, setBookingMoneyAmount] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const selected = results.find((r) => r.id === selectedId) ?? null;
  const amount = Number(bookingMoneyAmount) || 0;
  const canSubmit = !!selected && selected.linkable && !!bookingDate && amount > 0;

  const runSearch = useCallback(
    async (q: string) => {
      const seq = ++searchSeq.current;
      setSearching(true);
      setSearchError(null);
      const result = await bmrSearchLinkablePropertiesAction({ bmrId, query: q });
      // Drop stale responses: a newer search may have superseded this one.
      if (seq !== searchSeq.current) return;
      setSearching(false);
      if (result.ok) {
        setResults(result.data);
        // If the previously selected property fell out of the results, clear it.
        setSelectedId((cur) => (cur && result.data.some((r) => r.id === cur) ? cur : null));
      } else {
        setSearchError(result.error.message);
      }
    },
    [bmrId]
  );

  // Load the available properties whenever the dialog opens. Selections and
  // booking terms reset so stale state never carries between open/close cycles.
  // The dialog stays mounted across open/close (the primitive animates the
  // close), so form state must be re-initialized per open session. This
  // sync-on-open is intentional — the dialog primitive itself disables this
  // rule for its own mount-on-open effect (components/ui/dialog.tsx).
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResults([]);
    setSearchError(null);
    setSelectedId(null);
    setBookingDate(new Date().toISOString().slice(0, 10));
    setBookingMoneyAmount("");
    setSubmitting(false);
    setSubmitError(null);
    void runSearch("");
    return () => {
      if (searchTimer.current) {
        clearTimeout(searchTimer.current);
        searchTimer.current = null;
      }
    };
  }, [open, runSearch]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    return () => {
      if (searchTimer.current) {
        clearTimeout(searchTimer.current);
        searchTimer.current = null;
      }
    };
  }, []);

  function handleQueryChange(value: string) {
    setQuery(value);
    if (searchTimer.current) {
      clearTimeout(searchTimer.current);
    }
    searchTimer.current = setTimeout(() => {
      void runSearch(value);
    }, 300);
  }

  function selectProperty(id: string) {
    const property = results.find((r) => r.id === id);
    if (!property || !property.linkable) return;
    setSelectedId(property.id);
    setBookingMoneyAmount("");
    setSubmitError(null);
  }

  async function submit() {
    if (!selected || !selected.linkable) return;
    setSubmitting(true);
    setSubmitError(null);
    const result: ActionResult<{ linkId: string }> = await bmrLinkPlotAction({
      bmrId,
      propertyId: selected.id,
      bookingDate,
      bookingMoneyAmount: String(amount),
    });
    if (!result.ok) {
      setSubmitting(false);
      setSubmitError(result.error.message);
      return;
    }
    router.refresh();
    onClose();
  }

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      title="Link Property"
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={!canSubmit || submitting}>
            {submitting ? "Linking…" : "Link Property"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Search properties">
          <div className="relative">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
            </svg>
            <Input
              type="search"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Plot number / project…"
              className="pl-8"
              disabled={submitting}
            />
          </div>
        </Field>

        <div>
          <p className="mb-1.5 font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
            Available properties
          </p>
          {searchError ? <ActionError error={searchError} /> : null}
          {searching ? (
            <LoadingState label="Searching…" />
          ) : results.length === 0 ? (
            <p className="rounded-[7px] border border-dashed border-edge px-4 py-6 text-center text-[12.5px] text-muted">
              {query.trim()
                ? "No properties match your search."
                : "No properties can be linked to this BMR."}
            </p>
          ) : (
            <>
              <ul className="max-h-56 divide-y divide-edge-soft overflow-y-auto rounded-[7px] border border-edge-soft">
                {results.slice(0, MAX_RESULTS_SHOWN).map((r) => {
                  const isSelected = selectedId === r.id;
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        disabled={!r.linkable}
                        onClick={() => selectProperty(r.id)}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors",
                          r.linkable ? "hover:bg-surface-muted" : "cursor-not-allowed opacity-60",
                          isSelected && "bg-surface-muted"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            aria-hidden
                            className={cn(
                              "mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border",
                              isSelected ? "border-accent-strong bg-accent" : "border-edge-strong"
                            )}
                          />
                          <span className="min-w-0">
                            <span className="block font-mono text-[12.5px] text-foreground">
                              Plot {r.plot_number}
                            </span>
                            <span className="block truncate text-[12px] text-muted">
                              {r.project_name ?? "—"}
                            </span>
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          {r.linkable ? (
                            <>
                              <StatusPill status={r.status} />
                              <span className="font-mono text-[10.5px] text-subtle">
                                {r.size != null
                                  ? `${r.size}${r.size_unit ? ` ${r.size_unit}` : ""}`
                                  : "—"}
                              </span>
                            </>
                          ) : (
                            <span className="text-[11px] font-medium text-brick">
                              {r.already_linked ? "Already linked" : "Unavailable"}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {results.length > MAX_RESULTS_SHOWN ? (
                <p className="mt-1.5 text-[11px] text-subtle">
                  Showing {MAX_RESULTS_SHOWN} of {results.length}. Refine your search to narrow down.
                </p>
              ) : null}
            </>
          )}
        </div>
{selected ? (
          <div className="rounded-[7px] border border-edge-soft bg-surface-muted/40 p-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <p className="font-serif text-[14px] leading-tight text-foreground">
                Plot {selected.plot_number}
              </p>
              <StatusPill status={selected.status} />
            </div>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 border-b border-edge-soft pb-2.5 sm:grid-cols-2">
              <Kv label="Project" value={selected.project_name ?? "—"} />
              <Kv
                label="Size"
                value={
                  selected.size != null
                    ? `${selected.size}${selected.size_unit ? ` ${selected.size_unit}` : ""}`
                    : "—"
                }
              />
              <Kv label="Price" value={formatTaka(selected.price)} />
              <Kv label="Total cost" value={formatTaka(selected.price)} />
            </dl>
            <div className="grid gap-3 pt-3 sm:grid-cols-2">
              <Field label="Booking date *">
                <Input
                  type="date"
                  value={bookingDate}
                  onChange={(e) => setBookingDate(e.target.value)}
                />
              </Field>
              <Field label="Booking money amount (৳) *">
                <Input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={bookingMoneyAmount}
                  onChange={(e) => setBookingMoneyAmount(e.target.value)}
                  placeholder="0.00"
                />
              </Field>
            </div>
            <p className="mt-2.5 text-[11.5px] text-muted">
              Booking money becomes a payable term on this BMR. No other financial records are
              touched — installments, charges, payments and refunds stay exactly as they are.
            </p>
          </div>
        ) : null}

        <ActionError error={submitError} />
      </div>
    </CenteredDialog>
  );
}

function Kv({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <dt className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">{label}</dt>
      <dd className="text-right text-[12.8px] text-foreground">{value}</dd>
    </div>
  );
}