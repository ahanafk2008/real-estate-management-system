"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useTheme } from "@/components/theme/theme-provider";
import { useAccountPreferences } from "./account-preferences-provider";
import {
  DATE_FORMATS,
  TIMEZONES,
  type DateFormat,
} from "@/utils/account-preferences";
import type { ThemePreference } from "@/utils/theme";
import { cn } from "@/utils/format";

const THEME_OPTIONS: { value: ThemePreference; label: string; description: string }[] = [
  { value: "system", label: "System", description: "Follow OS preference" },
  { value: "light", label: "Light", description: "Light application theme" },
  { value: "dark", label: "Dark", description: "Dark application theme" },
];

/* Theme glyphs — same 24px/1.5px outline style as the section icons. */
const THEME_ICON_PATHS: Record<ThemePreference, string> = {
  system:
    "M9 17.25v1.007a3 3 0 0 1-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0 1 15 18.257V17.25m6-12V15a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 15V5.25A2.25 2.25 0 0 1 5.25 3h13.5A2.25 2.25 0 0 1 21 5.25Z",
  light:
    "M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z",
  dark: "M21.752 15.002A9.72 9.72 0 0 1 18 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 0 0 3 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 0 0 9.002-5.998Z",
};

function ThemeIcon({ theme, className }: { theme: ThemePreference; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className={cn("h-3.5 w-3.5 shrink-0", className)}
      aria-hidden
    >
      <path strokeLinecap="round" strokeLinejoin="round" d={THEME_ICON_PATHS[theme]} />
    </svg>
  );
}

interface RowProps {
  id: string;
  title: string;
  description: string;
  /** Optional id for the row title, so custom control groups can point
      aria-labelledby at it (native label/htmlFor is not enough for groups). */
  titleId?: string;
  /** Optional overrides for the row grid (e.g. a stacked desktop layout for
      controls that need the full panel width). Defaults are unchanged. */
  className?: string;
  /** Optional overrides for the control cell (e.g. stretching it across the
      row on desktop). Defaults are unchanged. */
  controlClassName?: string;
  children: React.ReactNode;
}

function SettingsRow({
  id,
  title,
  description,
  titleId,
  className,
  controlClassName,
  children,
}: RowProps) {
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-3 border-t border-edge py-4 first:border-t-0 first:pt-0 sm:grid-cols-[minmax(0,1fr)_minmax(220px,280px)] sm:items-center sm:gap-6",
        className
      )}
    >
      <div>
        {/* When titleId is set the row title names a custom control *group*
            via aria-labelledby, so the native htmlFor association is dropped
            (there is no single labelable control to point at). */}
        <label htmlFor={titleId ? undefined : id} id={titleId} className="text-sm font-medium text-foreground">
          {title}
        </label>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
      </div>
      <div className={cn("sm:justify-self-end", controlClassName)}>{children}</div>
    </div>
  );
}

/* Timezone picker.
   A native <select> pops an OS-rendered menu (Windows Chrome still draws the
   legacy system list) that cannot be styled, so the trigger and its list are
   drawn with the Meridian surfaces instead. This is a select-only combobox:
   DOM focus stays on the trigger and the highlighted row is exposed through
   aria-activedescendant, so Arrow/Enter/Escape/Tab all work while the popup
   needs no focus management of its own.
   Behaviour is untouched — the same option values are handed to onChange, so
   persistence and consumers are unaffected (values come from TIMEZONES). */
const TZ_OPTION_HEIGHT = 44; // touch-height row (desktop rows are 40px)
const TZ_LIST_PADDING = 8; // popup py-1, top + bottom

function TimezoneSelect({
  id,
  value,
  onChange,
  options,
  ariaLabel,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string; hint?: string }>;
  ariaLabel: string;
}) {
  const listboxId = `${id}-listbox`;
  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value)
  );
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const [placement, setPlacement] = useState<"bottom" | "top">("bottom");
  const [maxHeight, setMaxHeight] = useState(
    () => options.length * TZ_OPTION_HEIGHT + TZ_LIST_PADDING
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  function optionText(opt: { label: string; hint?: string }) {
    return opt.hint ? `${opt.label} — ${opt.hint}` : opt.label;
  }

  /* Keep the popup inside the viewport: flip it above the trigger when that
     side has more room, and cap the height so a short viewport scrolls the
     list internally instead of pushing the menu off-screen. Measured in the
     open handler (not an effect) so the first paint is already positioned. */
  const measure = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const needed = options.length * TZ_OPTION_HEIGHT + TZ_LIST_PADDING;
    // At least three rows must be reachable below, otherwise the popup is
    // flipped above the control. The list normally stays directly below (and
    // scrolls internally) as long as that much room is left.
    const usable = TZ_OPTION_HEIGHT * 3;
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const next = below < needed && above > below && below < usable ? "top" : "bottom";
    const space = next === "top" ? above : below;
    setPlacement(next);
    // Never taller than the room actually left on the chosen side, so the
    // popup cannot poke off-screen; shorter viewports scroll the list.
    setMaxHeight(Math.min(needed, Math.max(space, TZ_OPTION_HEIGHT)));
  }, [options.length]);

  function openMenu() {
    measure();
    setActiveIndex(selectedIndex);
    setOpen(true);
  }

  function commit(nextValue: string) {
    setOpen(false);
    if (nextValue !== value) onChange(nextValue);
    triggerRef.current?.focus({ preventScroll: true });
  }

  /* Outside click and Escape close the menu and hand focus back to the
     trigger; a viewport resize re-measures so the popup cannot end up
     off-screen. */
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    const onResize = () => measure();
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open, measure]);

  /* Keyboard navigation keeps the highlighted row in view. The scroll is
     applied to the list itself: scrollIntoView would also drag the page (and
     with it the trigger the popup is anchored to) when a row sits outside the
     viewport. */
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

  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    // Tab keeps its default meaning (move on) — the menu just closes.
    if (event.key === "Tab") {
      if (open) setOpen(false);
      return;
    }
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setOpen(false);
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openMenu();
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
      // Selects the highlighted option. Prevented so the trigger's click
      // handler does not immediately re-open the menu.
      event.preventDefault();
      const opt = options[activeIndex];
      if (opt) commit(opt.value);
    }
    // Enter/Space while closed fall through to the trigger's native click.
  }
  return (
    <div ref={rootRef} className="relative w-full lg:w-64">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={open ? `${id}-option-${activeIndex}` : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-edge bg-surface px-3.5 text-left text-sm text-foreground transition-colors duration-150",
          "min-h-[44px] py-2.5",
          "hover:border-edge-strong hover:bg-surface-muted",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
          "lg:min-h-[42px] lg:rounded-md lg:border-edge-strong lg:px-3 lg:py-2",
          open && "border-muted"
        )}
      >
        <span className="min-w-0 truncate">{optionText(options[selectedIndex])}</span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden
          className={cn(
            "pointer-events-none h-4 w-4 shrink-0 text-subtle transition-transform duration-150",
            open && "rotate-180"
          )}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
        </svg>
      </button>
      {/* Meridian popover state machine (.popover): 150ms fade/scale entrance,
          fully inert (and unclickable) while closed, no OS/browser chrome. */}
      <div
        ref={listRef}
        id={listboxId}
        role="listbox"
        aria-label={ariaLabel}
        aria-hidden={!open}
        data-open={open}
        inert={!open}
        className={cn(
          "popover absolute left-0 z-50 w-full overflow-y-auto overscroll-contain rounded-[7px] border border-edge bg-surface-raised py-1",
          placement === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5"
        )}
        style={{
          boxShadow: "var(--shadow-card)",
          maxHeight,
          transformOrigin: placement === "top" ? "bottom left" : "top left",
        }}
      >
        {options.map((opt, index) => {
          const isSelected = index === selectedIndex;
          const isActive = index === activeIndex;
          return (
            <button
              key={opt.value}
              id={`${id}-option-${index}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={isSelected}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => commit(opt.value)}
              className={cn(
                "flex w-full items-center gap-2.5 px-3.5 text-left text-sm text-foreground transition-colors duration-150",
                "min-h-[44px] lg:min-h-[40px]",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
                isSelected
                  ? "bg-accent-wash font-medium"
                  : isActive
                    ? "bg-surface-muted"
                    : "hover:bg-surface-muted"
              )}
            >
              <span className="min-w-0 flex-1 truncate">{optionText(opt)}</span>
              {isSelected ? (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden
                  className="h-4 w-4 shrink-0 text-accent"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                </svg>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SegmentedTheme({ value, onChange }: { value: ThemePreference; onChange: (v: ThemePreference) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className="flex w-full rounded-md border border-edge-strong bg-surface-muted p-0.5 sm:w-auto"
    >
      {THEME_OPTIONS.map((opt) => {
        const selected = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            title={opt.description}
            onClick={() => onChange(opt.value)}
            className={cn(
              "flex min-w-[4.5rem] flex-1 items-center justify-center gap-1.5 rounded-[5px] px-3 py-2.5 text-sm font-medium transition-all duration-150 sm:flex-none lg:py-1.5 lg:text-xs",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
              selected
                ? "bg-accent text-accent-foreground shadow-sm"
                : "text-muted hover:text-foreground"
            )}
          >
            <ThemeIcon theme={opt.value} />
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* Date format picker: one semantic radio group, laid out for the screen it is
   running on.
   - Mobile (<1024px): the approved grouped list — radio indicator, option name
     and a quiet secondary example/explanation underneath, touch-friendly rows.
   - Desktop (>=1024px): the same single grouped container switches to compact
     horizontal rows (~44px) — option name on the left, example in a right-hand
     secondary column, so the extra width is actually used instead of being
     poured into vertical stack. A subtle accent wash + 2px inset bar marks the
     selection (no card, no thick border).
   Values come straight from DATE_FORMATS — unchanged persistence. */
function DateFormatOptions({
  value,
  onChange,
  labelledById,
}: {
  value: DateFormat;
  onChange: (v: DateFormat) => void;
  /** Points at the row title (pref-date-title) so the group is named by the
      visible "Date format" heading instead of a duplicate hidden label. */
  labelledById?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={labelledById ? undefined : "Date format"}
      aria-labelledby={labelledById}
      className="grid w-full divide-y divide-edge rounded-lg border border-edge lg:max-w-[520px]"
    >
      {DATE_FORMATS.map((opt) => {
        const selected = value === opt.value;
        return (
          <label
            key={opt.value}
            className={cn(
              "relative flex cursor-pointer items-center gap-3 px-3.5 py-3 transition-colors duration-150",
              "first:rounded-t-[7px] last:rounded-b-[7px]",
              "has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus",
              // Desktop only: compact single-line row height.
              "lg:px-3.5 lg:py-3",
              selected
                ? "bg-accent-wash lg:shadow-[inset_2px_0_0_0_var(--accent)]"
                : "lg:hover:bg-surface-muted"
            )}
          >
            {/* Transparent overlay input: the whole row is the native control */}
            <input
              type="radio"
              name="account-date-format"
              value={opt.value}
              checked={selected}
              onChange={() => onChange(opt.value)}
              className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
            />
            <span
              aria-hidden
              className={cn(
                "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-150",
                selected ? "border-accent" : "border-edge-strong"
              )}
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full transition-all duration-150",
                  selected ? "scale-100 bg-accent" : "scale-0 bg-transparent"
                )}
              />
            </span>
            {/* Mobile: name and example stack. Desktop: the wrapper becomes a
                row and the example moves into its own secondary column. */}
            <span className="min-w-0 flex-1 lg:flex lg:items-baseline lg:gap-4">
              <span
                className={cn(
                  "block truncate text-sm",
                  selected ? "font-medium text-foreground" : "text-foreground",
                  "lg:min-w-0 lg:flex-1"
                )}
              >
                {opt.label}
              </span>
              <span className="block text-xs text-muted lg:w-40 lg:shrink-0">
                {opt.value === "system" ? "Uses the browser locale." : opt.hint}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function PreferencesPanel() {
  const { preferences, setPreference } = useAccountPreferences();
  // Touch the theme provider so it re-applies on cross-tab changes too.
  const { setPreference: setThemePreference } = useTheme();
  // Preference writes are synchronous local persistence wrapped in a
  // transition; the pending flag is surfaced as aria-busy only (updates are
  // instant, so there is no real loading state to fake).
  const [isPending, startTransition] = useTransition();

  function handleTheme(next: ThemePreference) {
    startTransition(() => {
      setPreference("theme", next);
      setThemePreference(next);
    });
  }

  function handleTimezone(next: string) {
    startTransition(() => setPreference("timezone", next));
  }

  function handleDateFormat(next: DateFormat) {
    startTransition(() => setPreference("dateFormat", next));
  }

  const timezoneOptions = TIMEZONES.map((t) => ({ value: t.value, label: t.label }));

  return (
    <div role="group" aria-label="Preferences" aria-busy={isPending || undefined} className="divide-y divide-edge">
      <SettingsRow
        id="pref-theme"
        title="Theme"
        description="Light, dark, or follow your operating system."
      >
        <SegmentedTheme value={preferences.theme} onChange={handleTheme} />
      </SettingsRow>

      <SettingsRow
        id="pref-timezone"
        title="Timezone"
        description="Used for every date and time in this application."
        // Below 1024px the picker fills its column (the custom trigger sizes to
        // its text, not to the widest option like the old native <select>);
        // from 1024px up the control column keeps its existing 16rem/right-
        // aligned desktop layout.
        controlClassName="sm:justify-self-stretch lg:justify-self-end"
      >
        <TimezoneSelect
          id="pref-timezone"
          value={preferences.timezone}
          onChange={handleTimezone}
          options={timezoneOptions}
          ariaLabel="Timezone"
        />
      </SettingsRow>

      <SettingsRow
        id="pref-date"
        titleId="pref-date-title"
        title="Date format"
        description="Choose how dates appear in lists, records, and receipts."
        // Desktop: the picker is a list of compact horizontal rows, so the row
        // stacks (title/description above the control) and the control cell
        // stretches across the panel instead of being squeezed into the narrow
        // control column used by the theme/timezone controls.
        className="lg:grid-cols-1 lg:gap-3"
        controlClassName="lg:w-full lg:justify-self-stretch"
      >
        <DateFormatOptions
          value={preferences.dateFormat}
          onChange={handleDateFormat}
          labelledById="pref-date-title"
        />
      </SettingsRow>
    </div>
  );
}
