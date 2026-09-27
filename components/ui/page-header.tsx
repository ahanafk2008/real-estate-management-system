"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { universalSearchAction } from "@/app/actions/search";
import type { UniversalSearchResult } from "@/lib/search/types";
import { Spinner } from "@/components/ui/feedback";
import { cn } from "@/utils/format";
import { Icon } from "@/components/layout/icons";

export function PageHeader({
  title,
  subtitle,
  actions,
  backHref,
  eyebrow,
  actionsClassName,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  backHref?: string;
  eyebrow?: React.ReactNode;
  /** Extra classes for the actions cluster. Optional per-instance alignment without touching other routes. */
  actionsClassName?: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {backHref ? (
          <Link
            href={backHref}
            className="mb-1.5 inline-flex items-center gap-1 text-[12.8px] font-medium text-muted hover:text-foreground"
          >
            <Icon name="arrow" className="h-3.5 w-3.5 rotate-180" />
            Back
          </Link>
        ) : null}
        {eyebrow ? (
          <p className="mb-1 font-mono text-[10px] uppercase tracking-[1.3px] text-subtle">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="font-serif text-[26px] font-normal leading-[1.15] tracking-[-0.005em] text-foreground">
          {title}
        </h1>
        {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className={cn("flex shrink-0 flex-wrap items-center gap-2", actionsClassName)}>{actions}</div> : null}
    </div>
  );
}

export function SearchBar({
  placeholder = "Search…",
  defaultValue,
  name = "q",
  className,
  onChange,
  hiddenFields,
}: {
  placeholder?: string;
  defaultValue?: string;
  name?: string;
  className?: string;
  onChange?: (value: string) => void;
  /** Preserved as hidden inputs on GET submit so query-state (e.g. filters) survives a search. */
  hiddenFields?: Record<string, string | undefined>;
}) {
  return (
    <form role="search" className={cn("relative w-full sm:max-w-xs", className)}>
      {Object.entries(hiddenFields ?? {}).map(([key, value]) =>
        value ? <input key={key} type="hidden" name={key} value={value} /> : null
      )}
      <Icon
        name="search"
        className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
      />
      <input
        name={name}
        defaultValue={defaultValue}
        placeholder={placeholder}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        className={cn(
          "h-9 w-full rounded-[7px] border border-edge bg-surface pl-8 pr-3 text-[13px] text-foreground",
          "placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
        )}
      />
    </form>
  );
}

interface GlobalSearchState {
  status: "idle" | "loading" | "done" | "error";
  result: UniversalSearchResult | null;
  errorMessage: string | null;
}

const SEARCH_DEBOUNCE_MS = 250;

/* Results-listbox geometry. The previous fixed `max-h-96` (384px) exceeded the
   room left under the mobile header on short landscape viewports (568×320 etc.)
   and the bottom results sat physically below the viewport. The cap is now
   measured against the viewport, following the viewport-aware dropdown menus
   used elsewhere (document upload, TrashFilters, TrashRowActions). */
const SEARCH_MENU_MAX_HEIGHT = 384; // desktop cap — matches the previous max-h-96
const SEARCH_MENU_GAP = 4; // input → listbox spacing (mt-1)
const SEARCH_MENU_GUTTER = 12; // clearance kept from the viewport bottom
const SEARCH_MENU_MIN_HEIGHT = 44; // never collapse below one result row

export function GlobalSearch({
  placeholder = "Search…",
  shortcut = true,
  className,
  autoFocus = false,
}: {
  placeholder?: string;
  shortcut?: boolean;
  className?: string;
  /** Focus the input on mount. Only used by the mobile header search trigger; desktop usage is unchanged. */
  autoFocus?: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const requestSeq = useRef(0);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [state, setState] = useState<GlobalSearchState>({ status: "idle", result: null, errorMessage: null });
  const [menuMaxHeight, setMenuMaxHeight] = useState(SEARCH_MENU_MAX_HEIGHT);

  /* Viewport-aware budget for the results listbox: measured from the input so
     the list can never extend past the bottom of the viewport — on short
     landscape screens the list scrolls inside this budget instead of hanging
     below the fold. Called before opening so the first paint is already
     positioned, and re-run on resize while the list is open. The listbox is
     anchored to the sticky header, so scrolling cannot invalidate it. */
  const measureMenuHeight = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    const rect = input.getBoundingClientRect();
    const available = window.innerHeight - rect.bottom - SEARCH_MENU_GAP - SEARCH_MENU_GUTTER;
    setMenuMaxHeight(Math.max(Math.min(SEARCH_MENU_MAX_HEIGHT, available), SEARCH_MENU_MIN_HEIGHT));
  }, []);

  const trimmed = query.trim();
  const groups = state.result?.groups ?? [];
  const flatRows = groups.flatMap((g) => g.rows);

  // Debounced universal search with stale-request protection: only the latest
  // request may publish results, so an older response can never overwrite a
  // newer query's output. Database failures surface as a real error state —
  // never as "no results". (Clearing an empty query resets state in the input's
  // onChange handler, not here, to avoid cascading effect renders.)
  useEffect(() => {
    if (!trimmed) return;
    const seq = ++requestSeq.current;
    const timer = setTimeout(async () => {
      setState((s) => ({ ...s, status: "loading" }));
      const response = await universalSearchAction(trimmed);
      if (requestSeq.current !== seq) return; // a newer request superseded this one
      if (!response.ok) {
        setState({ status: "error", result: null, errorMessage: response.error.message });
      } else {
        setState({ status: "done", result: response.data, errorMessage: null });
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed]);

  // Ctrl+K / Cmd+K (and the legacy "/") focus the permanent global search from
  // any route; clicking outside closes the dropdown.
  useEffect(() => {
    if (!shortcut) return;
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const typing = tag === "input" || tag === "textarea" || target?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }
      if (e.key === "/" && !typing) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    }
    function onMouseDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [shortcut]);

  function openResult(href: string) {
    setOpen(false);
    setActiveIndex(-1);
    // The query stays visible in the input after navigation.
    router.push(href);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      measureMenuHeight();
      setOpen(true);
      setActiveIndex((i) => Math.min(i + 1, flatRows.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter") {
      if (open && activeIndex >= 0 && flatRows[activeIndex]) {
        e.preventDefault();
        openResult(flatRows[activeIndex].href);
      }
      // Enter without a highlighted result falls through to the form submit,
      // which routes to the grouped /search results page.
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setActiveIndex(-1);
      }
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = trimmed;
    setOpen(false);
    setActiveIndex(-1);
    if (q) router.push(`/search?q=${encodeURIComponent(q)}`);
  }

  const loading = state.status === "loading";
  const showDropdown = open && trimmed.length > 0;
  const activeId = activeIndex >= 0 ? `gs-option-${activeIndex}` : undefined;

  /* Rotation / window resize while the listbox is open: the available space
     under the input changes, so re-measure to keep the menu inside the
     viewport (e.g. 568×320 landscape → portrait). */
  useEffect(() => {
    if (!showDropdown) return;
    measureMenuHeight();
    window.addEventListener("resize", measureMenuHeight);
    return () => window.removeEventListener("resize", measureMenuHeight);
  }, [showDropdown, measureMenuHeight]);

  return (
    <div ref={containerRef} className={cn("relative w-full", className)}>
      <form role="search" onSubmit={handleSubmit} aria-busy={loading || undefined}>
        <Icon
          name="search"
          className="pointer-events-none absolute left-2.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-subtle"
        />
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          value={query}
          onChange={(e) => {
            const value = e.target.value;
            setQuery(value);
            if (value.trim()) {
              measureMenuHeight();
              setOpen(true);
            } else {
              setState({ status: "idle", result: null, errorMessage: null });
              setOpen(false);
              setActiveIndex(-1);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls="global-search-listbox"
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          className={cn(
            "h-9 w-full rounded-[7px] border border-edge bg-surface pl-8 text-[13px] text-foreground",
            shortcut ? "pr-12" : "pr-3",
            "placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          )}
        />
        {loading ? (
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2">
            <Spinner className="h-3.5 w-3.5" />
          </span>
        ) : shortcut ? (
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-edge bg-surface-muted px-1.5 font-mono text-[10px] text-muted">
            Ctrl K
          </span>
        ) : null}
      </form>
      {showDropdown ? (
        <div
          id="global-search-listbox"
          role="listbox"
          aria-label="Search results"
          className="absolute left-0 right-0 top-full z-40 mt-1 overflow-y-auto overscroll-contain rounded-[7px] border border-edge bg-surface shadow-lg"
          style={{ maxHeight: menuMaxHeight }}
        >
          {state.status === "error" ? (
            <p className="px-3 py-3 text-[12.5px] text-brick">
              Search failed: {state.errorMessage ?? "unexpected error"}. Please try again.
            </p>
          ) : state.status === "done" && flatRows.length === 0 ? (
            <p className="px-3 py-3 text-[12.5px] text-muted">
              No results for “{trimmed}”. Try a name, phone, BMR number, plot or receipt reference.
            </p>
          ) : (
            <>
              {groups.map((group) => {
                let base = 0;
                const before = groups.slice(0, groups.indexOf(group));
                for (const g of before) base += g.rows.length;
                return (
                  <div key={group.entity} className="border-b border-edge-soft last:border-b-0">
                    <p className="bg-surface-muted px-3 py-1 text-[10px] font-medium uppercase tracking-[1px] text-subtle">
                      {group.title}
                      <span className="ml-1.5 font-mono text-[9.5px]">{group.total}</span>
                    </p>
                    {group.rows.map((row, i) => {
                      const index = base + i;
                      return (
                        <button
                          key={row.id}
                          id={`gs-option-${index}`}
                          type="button"
                          role="option"
                          aria-selected={index === activeIndex}
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={() => openResult(row.href)}
                          className={cn(
                            "flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left",
                            index === activeIndex ? "bg-accent-wash" : "hover:bg-surface-muted"
                          )}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-[13px] text-foreground">{row.title}</span>
                            {row.meta ? (
                              <span className="block truncate text-[11px] text-muted">{row.meta}</span>
                            ) : null}
                          </span>
                          <span className="shrink-0 text-[10.5px] text-subtle">Open</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => openResult(`/search?q=${encodeURIComponent(trimmed)}`)}
                className="w-full border-t border-edge-soft bg-surface-muted px-3 py-2 text-left text-[12px] font-medium text-accent hover:underline"
              >
                See all results for “{trimmed}”
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function FilterBar({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-[7px] border border-edge-soft bg-surface px-3 py-2",
        className
      )}
    >
      {children}
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  scrollFade = false,
}: {
  tabs: { key: string; label: string; href: string; count?: number }[];
  active: string;
  /**
   * Opt-in horizontal-scroll affordance: fades the strip edges while more tabs
   * are reachable in that direction. Off by default so routes that do not opt in
   * render byte-identically; enabled for BMR Accounts where the tab row is wide
   * enough to overflow a 320px viewport.
   */
  scrollFade?: boolean;
}) {
  const pathname = usePathname();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: false, end: false });

  useEffect(() => {
    if (!scrollFade) return;
    const el = scrollerRef.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      setEdge({ start: el.scrollLeft > 1, end: el.scrollLeft < max - 1 });
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      ro.disconnect();
    };
  }, [scrollFade]);

  /* Edge fades: right while more tabs follow, both mid-scroll, left at the end.
     No mask at all when the row fits (or scrollFade is off). */
  const maskImage =
    edge.start && edge.end
      ? "linear-gradient(to right, transparent, #000 20px, #000 calc(100% - 20px), transparent)"
      : edge.end
        ? "linear-gradient(to right, #000 calc(100% - 20px), transparent)"
        : edge.start
          ? "linear-gradient(to left, #000 calc(100% - 20px), transparent)"
          : undefined;

  return (
    <div
      ref={scrollerRef}
      className="flex items-center gap-0 overflow-x-auto border-b border-edge-soft"
      style={maskImage ? { WebkitMaskImage: maskImage, maskImage } : undefined}
    >
      {tabs.map((t) => {
        const isActive = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            className={cn(
              "relative -mb-px shrink-0 px-3.5 py-2.5 text-[12.8px] transition-colors",
              isActive
                ? "font-medium text-foreground"
                : "text-faint hover:text-foreground"
            )}
            aria-current={isActive ? "page" : undefined}
          >
            <span className="flex items-center gap-1.5">
              {t.label}
              {typeof t.count === "number" ? (
                <span className="font-mono text-[10.5px] text-subtle">{t.count}</span>
              ) : null}
            </span>
            {isActive ? (
              <span
                aria-hidden
                className="absolute inset-x-0 -bottom-px h-[2px] bg-accent-strong"
              />
            ) : null}
            <span className="sr-only">{pathname}</span>
          </Link>
        );
      })}
    </div>
  );
}
