"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Tabs } from "@/components/ui/page-header";
import { cn } from "@/utils/format";

/* Listbox geometry. The same numbers the app's other Meridian dropdowns use
   (account section selector, activity filters, link-plot / settlement / payment
   forms), so the popup measures, flips and clamps identically. */
const OPTION_HEIGHT = 44; // listbox row height
const GROUP_HEIGHT = 28; // group heading row (h-7)
const LIST_PADDING = 8; // popup py-1 (top + bottom)
const LIST_BORDER = 2; // popup 1px border × 2 — `maxHeight` is border-box, so it must be budgeted
const LIST_GAP = 4; // trigger → popup spacing
const LIST_MAX_HEIGHT = 420; // cap for the 12-section list; anything longer scrolls inside
const LIST_MIN_WIDTH = 168; // keeps option rows readable on a narrow trigger
const VIEWPORT_GUTTER = 12; // shallowest clearance kept from the viewport edge

/** One BMR section tab — the same record the desktop rail renders. */
export type BmrSectionTab = { key: string; label: string; href: string };

/**
 * Mobile-only display labels. The desktop rail keeps its own "Dev Charges"
 * label verbatim; the phone selector spells the section out in full (the name
 * the section list uses across the product). Destinations are unchanged —
 * only the visible text differs.
 */
const MOBILE_LABELS: Record<string, string> = {
  "dev-charges": "Development Charges",
};

/**
 * Preferred option grouping for the mobile selector. Every existing section
 * key appears exactly once; the keys are the same `?tab=` values the routes
 * already use, so no destination is added or changed.
 */
const MOBILE_GROUPS: { label: string; keys: string[] }[] = [
  { label: "Account", keys: ["overview", "properties"] },
  {
    label: "Financial",
    keys: [
      "financial",
      "installments",
      "payments",
      "dev-charges",
      "registration-charges",
      "refunds",
    ],
  },
  { label: "Ownership & Registration", keys: ["land-registration", "ownership"] },
  { label: "Records", keys: ["documents", "audit"] },
];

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
 * Custom Meridian dropdown for the mobile BMR section navigation. The
 * horizontally scrollable tab rail only ever fit desktop widths (its 12 tabs
 * measure ~1140px against a 320–430px phone), so on phones the sections were
 * reachable only by repeated left/right swiping. This control replaces that
 * rail below the lg breakpoint with one tap-to-open list.
 *
 * UI only: the exact same section records — same keys, same `?tab=` hrefs,
 * same current section — are reported through `onSelect`, and the parent
 * pushes the tab's href. The URL stays the source of truth: after a direct
 * link, reload or back/forward navigation the committed tab re-renders this
 * trigger from the same `value` prop — no separate navigation state.
 *
 * The list is portalled to <body> and anchored to the viewport: an
 * overflow-hidden ancestor would otherwise crop a locally-positioned list, and
 * the page can scroll on short viewports. The list flips above the trigger
 * only when that side really has more room and scrolls internally when neither
 * side fits.
 */
function MobileSectionSelect({
  id,
  value,
  tabs,
  onSelect,
  ariaLabel,
}: {
  id: string;
  value: string;
  tabs: BmrSectionTab[];
  onSelect: (key: string) => void;
  ariaLabel: string;
}) {
  const listboxId = `${id}-listbox`;

  /* Grouped options in keyboard order. Group headings are visual + labelling
     rows only, so a flat index is computed across the groups for arrow-key
     navigation and scroll sync. */
  const { groups, options } = useMemo(() => {
    const byKey = new Map(tabs.map((tab) => [tab.key, tab]));
    const claimed = new Set<string>();
    const labelOf = (tab: BmrSectionTab) => MOBILE_LABELS[tab.key] ?? tab.label;
    const raw = MOBILE_GROUPS.map((group) => {
      const items = group.keys
        .map((key) => byKey.get(key))
        .filter((tab): tab is BmrSectionTab => tab !== undefined)
        .map((tab) => {
          claimed.add(tab.key);
          return { key: tab.key, label: labelOf(tab), href: tab.href };
        });
      return { label: group.label, items };
    }).filter((group) => group.items.length > 0);
    /* Defensive: a section the grouping does not know still stays reachable —
       it is appended to the final group instead of silently disappearing. */
    const leftovers = tabs
      .filter((tab) => !claimed.has(tab.key))
      .map((tab) => ({ key: tab.key, label: labelOf(tab), href: tab.href }));
    if (leftovers.length > 0) {
      const last = raw[raw.length - 1];
      if (last) last.items.push(...leftovers);
      else raw.push({ label: "Sections", items: leftovers });
    }
    let cursor = 0;
    const grouped = raw.map((group) => ({
      label: group.label,
      items: group.items.map((item) => ({ ...item, index: cursor++ })),
    }));
    return { groups: grouped, options: grouped.flatMap((group) => group.items) };
  }, [tabs]);

  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.key === value)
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
    const needed = options.length * OPTION_HEIGHT + groups.length * GROUP_HEIGHT + chrome;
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
  }, [groups.length, options.length]);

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

  function select(nextKey: string) {
    closeDropdown(true);
    onSelect(nextKey);
  }

  /* Escape is handled on the trigger (and stopped there) so nothing above the
     navigation listens to the same key press; arrow/Home/End move the
     highlight and Enter/Space confirms it, matching the app's other Meridian
     dropdowns. */
  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      event.stopPropagation();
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
      if (option) select(option.key);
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
    const row = list?.querySelector(`[data-option-index="${activeIndex}"]`) as HTMLElement | null;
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
        className="flex h-11 w-full items-center justify-between gap-2 rounded-[7px] border border-edge bg-surface px-3 text-left text-[13px] text-foreground transition-colors duration-100 hover:border-edge-strong hover:bg-surface-muted focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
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
              {groups.map((group, groupIndex) => {
                const headingId = `${listboxId}-group-${groupIndex}`;
                return (
                  <div key={group.label} role="group" aria-labelledby={headingId}>
                    <div
                      id={headingId}
                      role="presentation"
                      className="flex h-7 items-end px-3.5 pb-1 font-mono text-[10.5px] uppercase tracking-[1.3px] text-subtle"
                    >
                      {group.label}
                    </div>
                    {group.items.map((item) => {
                      const isSelected = item.key === value;
                      const isActive = item.index === activeIndex;
                      return (
                        <button
                          key={item.key}
                          id={`${listboxId}-option-${item.index}`}
                          data-option-index={item.index}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          tabIndex={-1}
                          onMouseEnter={() => setActiveIndex(item.index)}
                          onClick={() => select(item.key)}
                          className={cn(
                            "flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] transition-colors duration-100",
                            isActive
                              ? "bg-accent-wash text-foreground"
                              : "text-foreground hover:bg-surface-muted"
                          )}
                        >
                          <span className="truncate">{item.label}</span>
                          {isSelected ? (
                            <CheckIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

/**
 * BMR detail section navigation.
 *
 * Desktop (>=1024px, the AppShell's own desktop breakpoint): the existing
 * horizontal tab rail, unchanged.
 *
 * Mobile (<1024px): one Meridian dropdown. The 12-section rail (~1140px wide)
 * only ever fit desktop widths, so phones had to swipe a narrow strip to reach
 * sections such as Development Charges, Registration Charges or Ownership; the
 * dropdown exposes every section in a single tap and needs no horizontal
 * scrolling. It reports the exact same `?tab=` hrefs the rail's links use, so
 * direct URLs, deep links and Back/Forward keep behaving identically.
 */
export function BmrSectionNav({
  tabs,
  active,
}: {
  tabs: BmrSectionTab[];
  active: string;
}) {
  const router = useRouter();
  const selectId = useId();

  const setSection = useCallback(
    (key: string) => {
      const tab = tabs.find((candidate) => candidate.key === key);
      /* Same href push the rail's <Link> performs; re-selecting the current
         section only closes the list. */
      if (tab && tab.key !== active) router.push(tab.href);
    },
    [active, router, tabs]
  );

  return (
    <>
      {/* Desktop rail — hidden (not rendered visually) below lg, so phones
          never get a horizontally scrollable section strip. */}
      <div className="hidden lg:block">
        <Tabs tabs={tabs} active={active} scrollFade />
      </div>

      {/* Mobile selector (<1024px) — replaces the rail entirely. */}
      <div className="lg:hidden">
        <MobileSectionSelect
          id={selectId}
          value={active}
          tabs={tabs}
          onSelect={setSection}
          ariaLabel="BMR section"
        />
      </div>
    </>
  );
}

