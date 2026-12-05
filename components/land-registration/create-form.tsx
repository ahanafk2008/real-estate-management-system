"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import {
  landRegistrationBmrPlotsAction,
  landRegistrationCreateAction,
} from "@/app/actions/landRegistration";
import { searchLedgerAction } from "@/app/actions/search";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea, ActionError } from "@/components/ui/input";
import { cn, formatFileSize } from "@/utils/format";

const UNITS = ["katha", "decimal", "satak", "square_feet", "square_meter", "bigha", "acre"];

/* Module-level so the dropdown's measure callback needs no reactive deps —
   the values are raw lowercase enums used as both label and submitted value. */
const UNIT_OPTIONS = UNITS.map((unit) => ({ value: unit, label: unit }));

interface BmrPlot {
  bmr_property_id: string;
  plot_number: string;
  size: number | null;
  size_unit: string | null;
}

interface PlotIdentifiers {
  mouza: string;
  khatian: string;
  dag: string;
}

const EMPTY_IDENTIFIERS: PlotIdentifiers = { mouza: "", khatian: "", dag: "" };

const OPTION_HEIGHT = 44; // listbox row height
const LIST_PADDING = 8; // popup py-1 (top + bottom)
const LIST_BORDER = 2; // popup 1px border × 2 — `maxHeight` is border-box, so it must be budgeted
const LIST_GAP = 4; // trigger → popup spacing (mt-1 / mb-1)
const LIST_MAX_HEIGHT = 320; // cap for long lists; anything longer scrolls inside
const VIEWPORT_GUTTER = 12; // shallowest clearance kept from the viewport edge

/** Viewport-anchored geometry for the portalled popup. */
type PopupCoords = {
  left: number;
  width: number;
  /** Trigger edge the popup is attached to (its top when flipped up). */
  top: number;
  placement: "top" | "bottom";
  maxHeight: number;
};

function ChevronDownIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function CheckIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/**
 * Meridian dropdown for the "Plot size unit" field. The raw lowercase unit
 * values from UNITS (katha, decimal, satak, square_feet, square_meter, bigha,
 * acre) are both the visible labels and the submitted values — nothing is
 * prettified. UI only: the chosen value flows into the existing
 * `plotSizeUnit` state via `onChange`, exactly like the native select.
 */
function PlotSizeUnitSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const options = UNIT_OPTIONS;
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopupCoords | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  );

  /* The list is portalled to <body> and anchored to the viewport, so no
     clipping ancestor can crop it (cards, scroll containers, the page shell).
     Space is measured on the trigger so the list only flips above it when that
     side really has more room, and it never exceeds that side's usable height —
     measured while opening, so the first paint is already positioned. */
  const measure = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    /* Border-box: the 1px top/bottom borders live inside `maxHeight`, so a
       budget that only counts rows + padding overflows by 2px and paints a
       scrollbar on a list that already fits. */
    const chrome = LIST_PADDING + LIST_BORDER;
    const needed = UNIT_OPTIONS.length * OPTION_HEIGHT + chrome;
    const below = window.innerHeight - rect.bottom - LIST_GAP - VIEWPORT_GUTTER;
    const above = rect.top - LIST_GAP - VIEWPORT_GUTTER;
    const target = Math.min(needed, LIST_MAX_HEIGHT);
    const placement = below < target && above > below ? "top" : "bottom";
    const available = placement === "top" ? above : below;
    setCoords({
      left: rect.left,
      width: rect.width,
      top: placement === "top" ? rect.top - LIST_GAP : rect.bottom + LIST_GAP,
      placement,
      maxHeight: Math.max(Math.min(target, available), OPTION_HEIGHT),
    });
  }, []);

  function openDropdown() {
    measure();
    setActiveIndex(selectedIndex);
    setOpen(true);
  }

  function closeDropdown(refocus = false) {
    setOpen(false);
    setActiveIndex(-1);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  }

  function select(optionValue: string) {
    onChange(optionValue);
    closeDropdown(true);
  }

  /* Escape is handled on the trigger (and stopped there) so the enclosing
     dialog, if any, which listens for Escape on the document, stays open
     while the list is dismissed. */
  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      event.stopPropagation();
      /* React's synthetic stopPropagation() only affects React's own
         delegation; the native Escape keypress still bubbles to the
         document, where an enclosing dialog (if any) closes itself. In
         the App Router React delegates from `document` — the same node a
         dialog listens on — so the native event needs
         stopImmediatePropagation to silence that listener too. */
      event.nativeEvent.stopImmediatePropagation();
      closeDropdown(true);
      return;
    }
    if (event.key === "Tab") {
      if (open) closeDropdown(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openDropdown();
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => Math.min(Math.max(index + step, 0), options.length - 1));
      return;
    }
    if ((event.key === "Home" || event.key === "End") && open) {
      event.preventDefault();
      setActiveIndex(event.key === "Home" ? 0 : options.length - 1);
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && open) {
      // Selects the highlighted row. Prevented so the trigger's click handler
      // does not immediately re-open the list.
      event.preventDefault();
      const option = options[activeIndex];
      if (option) select(option.value);
    }
    // Enter/Space while closed fall through to the trigger's native click.
  }

  // Outside pointer press closes the list.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      /* The list lives in a portal, so it is not inside containerRef. */
      if (containerRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      closeDropdown(false);
    }
    /* Capture phase so scrolling of any ancestor — the page, a scroll box —
       keeps the portalled popup glued to its trigger. */
    const reposition = () => measure();
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, measure]);

  /* Keep the highlighted row inside the scrolling list. The list itself is
     scrolled — scrollIntoView would also drag the page it is anchored to. */
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const row = list?.children.item(activeIndex) as HTMLElement | null;
    if (!list || !row) return;
    const listBox = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    if (rowBox.top < listBox.top) list.scrollTop -= listBox.top - rowBox.top;
    else if (rowBox.bottom > listBox.bottom) list.scrollTop += rowBox.bottom - listBox.bottom;
  }, [open, activeIndex]);

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Plot size unit"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={
          open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined
        }
        onClick={() => (open ? closeDropdown(false) : openDropdown())}
        onKeyDown={handleTriggerKeyDown}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-[7px] border border-edge bg-surface px-3 text-left text-[13px] text-foreground transition-colors duration-100 hover:border-edge-strong hover:bg-surface-muted focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent sm:h-[42px]"
      >
        <span className="truncate">{options[selectedIndex].label}</span>
        <ChevronDownIcon
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-subtle transition-transform duration-100",
            open && "rotate-180"
          )}
        />
      </button>

      {open && coords
        ? createPortal(
            <div
              ref={listRef}
              id={listboxId}
              role="listbox"
              aria-label="Plot size unit options"
              onKeyDown={handleTriggerKeyDown}
              className={cn(
                "fixed z-[60] overflow-y-auto overscroll-contain rounded-[7px] border border-edge bg-surface-raised py-1",
                "motion-safe:animate-[slide-up_120ms_var(--ease-default)]"
              )}
              style={{
                left: coords.left,
                width: coords.width,
                maxHeight: coords.maxHeight,
                boxShadow: "var(--shadow-card)",
                transformOrigin:
                  coords.placement === "top" ? "bottom left" : "top left",
                ...(coords.placement === "top"
                  ? { bottom: window.innerHeight - coords.top }
                  : { top: coords.top }),
              }}
            >
              {options.map((option, index) => {
                const isSelected = index === selectedIndex;
                const isActive = index === activeIndex;
                return (
                  <button
                    key={option.value}
                    id={`${listboxId}-option-${index}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={-1}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => select(option.value)}
                    className={cn(
                      "flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] transition-colors duration-100",
                      isActive
                        ? "bg-accent-wash text-foreground"
                        : "text-foreground hover:bg-surface-muted"
                    )}
                  >
                    <span className="truncate">{option.label}</span>
                    {isSelected ? <CheckIcon className="h-3.5 w-3.5 shrink-0 text-accent" /> : null}
                  </button>
                );
              })}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

export function CreateLandRegistrationForm() {
  const router = useRouter();
  const [deedNumber, setDeedNumber] = useState("");
  const [registrationDate, setRegistrationDate] = useState("");
  const [purchaserName, setPurchaserName] = useState("");
  const [sellerName, setSellerName] = useState("");
  const [plotSize, setPlotSize] = useState("");
  const [plotSizeUnit, setPlotSizeUnit] = useState("katha");
  const [notes, setNotes] = useState("");

  const [bmr, setBmr] = useState<{ bmrId: string; bmrNumber: string | null; remaining: number } | null>(null);
  const [bmrQuery, setBmrQuery] = useState("");
  const [bmrResults, setBmrResults] = useState<{ bmr_id: string; bmr_number: string | null; remaining: number }[]>([]);
  const [searching, setSearching] = useState(false);

  const [plots, setPlots] = useState<BmrPlot[]>([]);
  const [identifiers, setIdentifiers] = useState<Record<string, PlotIdentifiers>>({});
  const [plotsLoading, setPlotsLoading] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function searchBmr() {
    if (!bmrQuery.trim()) return;
    setSearching(true);
    setError(null);
    const result = await searchLedgerAction(bmrQuery.trim(), { pageSize: 8 });
    if (!result.ok) {
      setSearching(false);
      setError(result.error.message);
      return;
    }
    setBmrResults(result.data);
    setSearching(false);
  }

  async function pickBmr(r: { bmr_id: string; bmr_number: string | null; remaining: number }) {
    setBmr({ bmrId: r.bmr_id, bmrNumber: r.bmr_number, remaining: r.remaining });
    setBmrResults([]);
    setBmrQuery("");
    setPlots([]);
    setIdentifiers({});
    setPlotsLoading(true);
    const result = await landRegistrationBmrPlotsAction(r.bmr_id);
    setPlotsLoading(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    setPlots(result.data);
    setIdentifiers(
      Object.fromEntries(result.data.map((p) => [p.bmr_property_id, { ...EMPTY_IDENTIFIERS }]))
    );
  }

  function clearBmr() {
    setBmr(null);
    setPlots([]);
    setIdentifiers({});
  }

  function setIdentifier(bmrPropertyId: string, key: keyof PlotIdentifiers, value: string) {
    setIdentifiers((prev) => ({
      ...prev,
      [bmrPropertyId]: { ...EMPTY_IDENTIFIERS, ...prev[bmrPropertyId], [key]: value },
    }));
  }

  function pickFile(f: File | null) {
    setError(null);
    if (!f) {
      setFile(null);
      return;
    }
    const allowed = ["image/jpeg", "image/png", "application/pdf"];
    if (!allowed.includes(f.type)) {
      setError("Only JPG, PNG or PDF files are allowed.");
      return;
    }
    if (f.size > 5 * 1024 * 1024) {
      setError("File must be 5 MB or smaller.");
      return;
    }
    setFile(f);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!bmr) {
      setError("Select a BMR account first.");
      return;
    }
    for (const p of plots) {
      const id = identifiers[p.bmr_property_id] ?? EMPTY_IDENTIFIERS;
      if (!id.mouza.trim() || !id.khatian.trim() || !id.dag.trim()) {
        setError(`Enter the Mouza, Khatian and Dag number for plot ${p.plot_number}.`);
        return;
      }
    }
    setBusy(true);
    setError(null);

    const result = await landRegistrationCreateAction({
      deedNumber,
      registrationDate,
      bmrId: bmr.bmrId,
      purchaserName,
      sellerName,
      plotSize,
      plotSizeUnit,
      notes: notes.trim() || null,
      plots: plots.map((p) => ({
        bmrPropertyId: p.bmr_property_id,
        mouza: identifiers[p.bmr_property_id].mouza.trim(),
        khatian: identifiers[p.bmr_property_id].khatian.trim(),
        dagNumber: identifiers[p.bmr_property_id].dag.trim(),
      })),
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }

    if (file) {
      const formData = new FormData();
      formData.set("registrationId", result.data.registrationId);
      formData.set("file", file);
      const response = await fetch("/api/land-registrations/documents/upload", { method: "POST", body: formData });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setBusy(false);
        setError(body?.error ?? "Registration created but the document upload failed.");
        return;
      }
    }

    router.push("/land-registration");
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="rounded-lg border border-edge bg-surface p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Deed number *">
            <Input value={deedNumber} onChange={(e) => setDeedNumber(e.target.value)} placeholder="e.g. 235/2024" required />
          </Field>
          <Field label="Date of registration *">
            <Input type="date" value={registrationDate} onChange={(e) => setRegistrationDate(e.target.value)} required />
          </Field>
          <Field label="Purchaser name *">
            <Input value={purchaserName} onChange={(e) => setPurchaserName(e.target.value)} placeholder="Name on the deed" required />
          </Field>
          <Field label="Seller name *">
            <Input value={sellerName} onChange={(e) => setSellerName(e.target.value)} placeholder="Name of the seller" required />
          </Field>
          <Field label="Plot size *" hint="Positive number">
            <Input type="number" min="0.01" step="0.01" value={plotSize} onChange={(e) => setPlotSize(e.target.value)} placeholder="0.00" required />
          </Field>
          <Field label="Plot size unit *">
            <PlotSizeUnitSelect value={plotSizeUnit} onChange={setPlotSizeUnit} />
          </Field>
          <Field label="Notes" className="sm:col-span-2">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes" />
          </Field>
        </div>
      </div>

      <div className="rounded-lg border border-edge bg-surface p-5">
        <div className="space-y-3">
          {bmr ? (
            <div className="flex items-center justify-between rounded-md border border-edge px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-foreground">BMR #{bmr.bmrNumber}</p>
                {bmr.remaining !== 0 ? (
                  <p className="mt-0.5 text-xs text-muted">
                    Outstanding balance ৳{bmr.remaining.toLocaleString("en-IN")} — this BMR must be fully paid
                    before it can be registered.
                  </p>
                ) : null}
              </div>
              <button type="button" className="text-xs text-muted underline underline-offset-4 hover:text-foreground" onClick={clearBmr}>
                Change
              </button>
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <Field label="BMR number *" className="flex-1">
                  <Input
                    placeholder="Enter BMR number (e.g. 506)"
                    value={bmrQuery}
                    onChange={(e) => setBmrQuery(e.target.value)}
                    inputMode="numeric"
                  />
                </Field>
                <Button type="button" variant="secondary" className="mt-6" disabled={searching} onClick={searchBmr}>
                  {searching ? "Searching…" : "Find"}
                </Button>
              </div>
              {bmrResults.length > 0 ? (
                <ul className="divide-y divide-edge rounded-md border border-edge">
                  {bmrResults.map((r) => (
                    <li key={r.bmr_id}>
                      <button
                        type="button"
                        onClick={() => pickBmr(r)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm hover:bg-surface-muted"
                      >
                        <span className="font-semibold text-foreground">BMR {r.bmr_number}</span>
                        <span className="text-xs text-muted">Remaining ৳{r.remaining.toLocaleString("en-IN")}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : bmrQuery.trim() && !searching ? (
                <p className="text-xs text-muted">No matching BMR.</p>
              ) : null}
            </>
          )}
        </div>
      </div>

      {bmr ? (
        <div className="rounded-lg border border-edge bg-surface p-5">
          <p className="text-sm font-semibold text-foreground">Land identifiers per plot</p>
          <p className="mt-0.5 text-xs text-muted">
            The combined registration covers every plot of this BMR. Enter the Mouza, Khatian and Dag
            number recorded for each plot on the deed.
          </p>
          <div className="mt-3 space-y-3">
            {plotsLoading ? (
              <p className="text-xs text-muted">Loading plots…</p>
            ) : plots.length === 0 ? (
              <p className="text-xs text-muted">This BMR has no plots to register.</p>
            ) : (
              plots.map((p) => {
                const id = identifiers[p.bmr_property_id] ?? EMPTY_IDENTIFIERS;
                return (
                  <div key={p.bmr_property_id} className="rounded-md border border-edge p-4">
                    <p className="text-sm font-semibold text-foreground">
                      Plot {p.plot_number}
                      {p.size != null ? (
                        <span className="ml-2 text-xs font-normal text-muted">
                          {p.size.toLocaleString("en-IN")} {p.size_unit ?? ""}
                        </span>
                      ) : null}
                    </p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      <Field label="Mouza *">
                        <Input
                          value={id.mouza}
                          onChange={(e) => setIdentifier(p.bmr_property_id, "mouza", e.target.value)}
                          placeholder="e.g. Rampal"
                        />
                      </Field>
                      <Field label="Khatian *">
                        <Input
                          value={id.khatian}
                          onChange={(e) => setIdentifier(p.bmr_property_id, "khatian", e.target.value)}
                          placeholder="e.g. 245"
                        />
                      </Field>
                      <Field label="Dag number *">
                        <Input
                          value={id.dag}
                          onChange={(e) => setIdentifier(p.bmr_property_id, "dag", e.target.value)}
                          placeholder="e.g. 1207"
                        />
                      </Field>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      <div className="rounded-lg border border-edge bg-surface p-5">
        <Field label="Deed document" hint="JPG, PNG or PDF, up to 5 MB">
          <input
            type="file"
            accept=".jpg,.jpeg,.png,.pdf"
            onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border file:border-edge file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground hover:file:bg-surface-muted"
          />
          {file ? (
            <p className="mt-1 text-xs text-muted">
              {file.name} · {formatFileSize(file.size)}
            </p>
          ) : null}
        </Field>
      </div>

      <ActionError error={error} />
      <div className="flex items-center justify-between border-t border-edge pt-4">
        <Button type="button" variant="secondary" onClick={() => router.back()}>
          Back
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save Registration"}
        </Button>
      </div>
    </form>
  );
}
