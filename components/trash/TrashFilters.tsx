"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/utils/format";

const ENTITY_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All types" },
  { value: "customers", label: "Customer" },
  { value: "projects", label: "Project" },
  { value: "properties", label: "Property" },
  { value: "customer_documents", label: "Customer Document" },
  { value: "bmr_documents", label: "BMR Document" },
];

const OPTION_HEIGHT = 44; // listbox row height
const LIST_PADDING = 8; // popup py-1 (top + bottom)
const LIST_BORDER = 2; // popup 1px border × 2 — `maxHeight` is border-box, so it must be budgeted
const LIST_GAP = 4; // trigger → popup spacing (mt-1 / mb-1)
const LIST_MAX_HEIGHT = 320; // cap for long lists; anything longer scrolls inside
const LIST_MIN_WIDTH = 176; // keeps the longest label ("Customer Document") readable on a narrow trigger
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
 * Custom Meridian dropdown for the trash page "Type" filter. A native
 * <select> pops an OS/browser-rendered menu (Windows Chrome still draws the
 * legacy system list) that cannot be styled, so the trigger and its list are
 * drawn with Meridian surfaces instead. UI only: the same ENTITY_FILTERS
 * values — including the empty "All types" entry first — in the same order
 * with `type ?? ""` as the displayed default are reported through `onChange`,
 * which submits the enclosing GET form exactly like the native select's
 * requestSubmit() did.
 *
 * The list is portalled to <body> and anchored to the viewport: a transformed
 * or overflow-hidden ancestor would otherwise crop a locally-positioned list,
 * and the page can scroll on short viewports. The list flips above the trigger
 * only when that side really has more room and scrolls internally when neither
 * side fits.
 */
function TrashTypeSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
}: {
  id: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  const listboxId = `${id}-listbox`;
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  );
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopupCoords | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  /* Bumped whenever the highlighted row must be pulled back into view even
     though the index itself does not change — a list the user scrolled by hand
     (or one re-measured smaller on resize) would otherwise leave the highlight
     outside the visible band. A native <select> always keeps it visible. */
  const [scrollTick, setScrollTick] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  /* Space is measured on the trigger while opening — so the first paint is
     already positioned — and re-measured on scroll/resize. The list only flips
     above the trigger when that side really has more room, and it never
     exceeds the room left on the chosen side: a short viewport scrolls the
     list internally instead of pushing the menu off-screen. */
  const measure = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const chrome = LIST_PADDING + LIST_BORDER;
    const needed = options.length * OPTION_HEIGHT + chrome;
    const below = window.innerHeight - rect.bottom - LIST_GAP - VIEWPORT_GUTTER;
    const above = rect.top - LIST_GAP - VIEWPORT_GUTTER;
    const target = Math.min(needed, LIST_MAX_HEIGHT);
    const placement = below < target && above > below ? "top" : "bottom";
    const available = placement === "top" ? above : below;
    /* Grows rightwards only and never past the viewport gutter, so a narrow
       trigger still gets readable rows without horizontal overflow. */
    const width = Math.max(
      rect.width,
      Math.min(LIST_MIN_WIDTH, window.innerWidth - VIEWPORT_GUTTER - rect.left)
    );
    setCoords({
      left: rect.left,
      width,
      top: placement === "top" ? rect.top - LIST_GAP : rect.bottom + LIST_GAP,
      placement,
      maxHeight: Math.max(Math.min(target, available), OPTION_HEIGHT),
    });
    /* Re-measuring can shrink the list under the highlighted row (short
       viewport), so the sync effect is asked to run again. */
    setScrollTick((tick) => tick + 1);
  }, [options.length]);

  /* Keyboard highlight moves always re-sync the scroll position, even when the
     target row is already the highlighted one. */
  function moveHighlight(target: number) {
    setActiveIndex(target);
    setScrollTick((tick) => tick + 1);
  }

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

  function select(nextValue: string) {
    onChange(nextValue);
    closeDropdown(true);
  }

  /* Escape is handled on the trigger (and stopped there) so an enclosing
     dialog — which listens for Escape on the document — stays open while the
     list is dismissed. */
  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      event.stopPropagation();
      /* React's synthetic stopPropagation() only affects React's own
         delegation; the native Escape keypress still bubbles to the document,
         where an enclosing dialog closes itself. React delegates from
         `document` in the App Router — the same node the dialog listens on —
         so the native event needs stopImmediatePropagation to silence that
         listener too. */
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
      moveHighlight(Math.min(Math.max(activeIndex + step, 0), options.length - 1));
      return;
    }
    if ((event.key === "Home" || event.key === "End") && open) {
      event.preventDefault();
      moveHighlight(event.key === "Home" ? 0 : options.length - 1);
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

  // Outside pointer press closes the list (the page keeps its own behavior).
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      /* The list lives in a portal, so it is not inside containerRef. */
      if (containerRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      closeDropdown(false);
    }
    /* Capture phase so scrolling of any ancestor — the page body — keeps the
       portalled popup glued to its trigger. Scrolling the list itself must not
       re-measure, and a trigger scrolled clear of the viewport dismisses the
       list rather than anchoring a cramped sliver to it. */
    function reposition(event?: Event) {
      const target = event?.target;
      if (target instanceof Node && listRef.current?.contains(target)) return;
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect && (rect.bottom < 0 || rect.top > window.innerHeight)) {
        closeDropdown(false);
        return;
      }
      measure();
    }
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
     scrolled — scrollIntoView would also drag the page it is anchored to when
     a row sits outside the viewport. `scrollTick` makes the effect re-run for
     highlight moves that keep the same index (Home on row 0, or a row the user
     scrolled away by hand), which a native <select> would also re-reveal. */
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const row = list?.children.item(activeIndex) as HTMLElement | null;
    if (!list || !row) return;
    const listBox = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    if (rowBox.top < listBox.top) list.scrollTop -= listBox.top - rowBox.top;
    else if (rowBox.bottom > listBox.bottom) list.scrollTop += rowBox.bottom - listBox.bottom;
  }, [open, activeIndex, scrollTick]);

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        ref={triggerRef}
        type="button"
        id={id}
        aria-label={ariaLabel}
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
        <span className="truncate">{options[selectedIndex]?.label}</span>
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
              aria-label={`${ariaLabel} options`}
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
                transformOrigin: coords.placement === "top" ? "bottom left" : "top left",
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

export function TrashFilters({ q, type }: { q?: string; type?: string }) {
  const filtered = Boolean(q || type);
  const [value, setValue] = useState(type ?? "");
  const formRef = useRef<HTMLFormElement>(null);
  const typeRef = useRef<HTMLInputElement>(null);
  const typeId = useId();

  /* Same filter path as the replaced native select: the chosen value is
     written to the form's `type` field and the GET form is submitted, so the
     server page keeps reading `?type=` exactly as before. */
  function applyType(next: string) {
    setValue(next);
    if (typeRef.current) typeRef.current.value = next;
    formRef.current?.requestSubmit();
  }

  return (
    <form ref={formRef} method="get" className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col">
        <label htmlFor={typeId} className="text-xs font-medium text-muted">Type</label>
        <input ref={typeRef} type="hidden" name="type" defaultValue={type ?? ""} />
        <div className="mt-1 w-full min-w-[140px]">
          <TrashTypeSelect
            id={typeId}
            value={value}
            options={ENTITY_FILTERS}
            onChange={applyType}
            ariaLabel="Trash type"
          />
        </div>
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
      {/* Trash-owned filter controls. Both cleared the Meridian mobile touch
          bar (live probe pre-fix: Apply 64x32, Clear filters 64x16) so they
          carry min-h-11 below sm; `sm:min-h-0` restores the exact previous
          desktop geometry (32px Apply, inline 16px Clear link). The shared
          primitives (Button/Input/SearchBar) are deliberately untouched — the
          sibling Activity / Audit Logs / Settlements suites measure them for
          containment only. */}
      <Button type="submit" size="sm" className="min-h-11 sm:min-h-0">
        Apply
      </Button>
      {filtered ? (
        <Link
          href="/trash"
          className="inline-flex min-h-11 items-center text-xs font-medium text-muted hover:text-foreground sm:min-h-0"
        >
          Clear filters
        </Link>
      ) : null}
    </form>
  );
}
