"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/utils/format";
import { useUserDateFormatter } from "@/utils/user-format";
import type { Profile } from "@/lib/server/auth";
import type { User } from "@supabase/supabase-js";
import type { InvitationRow } from "@/lib/repositories/invitation.repository";
import { Button } from "@/components/ui/button";
import { Input, Field } from "@/components/ui/input";
import { updateProfileAction } from "@/app/actions/account";
import { InviteStaffCard } from "@/components/settings/invite-staff-card";
import { PreferencesPanel } from "./preferences-panel";
import { ChangePasswordForm, SignOutOtherSessionsButton, RecoveryEmailForm } from "./security-forms";
import { MfaSecurityCard } from "./mfa-security-card";
import { ActivityTimeline } from "./activity-timeline";
import type { Database } from "@/lib/supabase/types";

type AuditLogRow = Database["public"]["Tables"]["audit_logs"]["Row"];

type Section = "account" | "security" | "activity" | "preferences" | "team";

/* Section glyphs — 24px grid, 1.5px stroke, matching the outline icon style
   used across the app (e.g. the security cards below). */
const SECTION_ICON_PATHS: Record<Section, string> = {
  account:
    "M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.5 20.25a7.5 7.5 0 0 1 15 0",
  security:
    "M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  preferences:
    "M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0m-9.75 0h9.75",
  team: "M18 18.72a9.094 9.094 0 0 0 3.741-.479 3 3 0 0 0-4.682-2.72m.94 3.198.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0 1 12 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 0 1 6 18.719m12 0a5.971 5.971 0 0 0-.941-3.197m0 0A5.995 5.995 0 0 0 12 12.75a5.995 5.995 0 0 0-5.058 2.772m0 0a3 3 0 0 0-4.681 2.72 8.986 8.986 0 0 0 3.74.477m.94-3.197a5.971 5.971 0 0 0-.94 3.197M15 6.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 3a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Zm-13.5 0a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z",
};

function SectionIcon({ section, className }: { section: Section; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className={cn("h-4 w-4 shrink-0", className)}
      aria-hidden
    >
      <path strokeLinecap="round" strokeLinejoin="round" d={SECTION_ICON_PATHS[section]} />
    </svg>
  );
}

const BASE_SECTIONS: { key: Section; label: string }[] = [
  { key: "account", label: "Account" },
  { key: "security", label: "Privacy & Security" },
  { key: "activity", label: "Activity" },
  { key: "preferences", label: "Preferences" },
];

/**
 * Batch 4Z Phase 2: the "Team" section (Add Staff) is registered ONLY when the
 * server passed the ADMIN-only inviteStaff context — a STAFF user never sees
 * it in the desktop sidebar or the mobile selector.
 */
function sectionsForWorkspace(hasInviteStaff: boolean): { key: Section; label: string }[] {
  if (!hasInviteStaff) return BASE_SECTIONS;
  const team: { key: Section; label: string } = { key: "team", label: "Team" };
  return [...BASE_SECTIONS.slice(0, 2), team, ...BASE_SECTIONS.slice(2)];
}

/* Canonical URL for a section. Declared at module scope so it stays
   referentially stable and can be shared by the desktop and mobile handlers. */
function sectionHref(s: Section): string {
  return s === "account" ? "/account" : `/account?section=${s}`;
}

/* Stable key for the mobile content wrapper. Mobile switching must never
   remount the wrapper (a remount has nothing to animate but can still force a
   full re-measure/re-paint of the panel and re-run child effects), so mobile
   uses this single constant key while desktop keeps `key={section}` so its
   entrance animation replays on every committed section change. */
const MOBILE_PANEL_KEY = "mobile-section-panel";

function roleLabel(role: "ADMIN" | "STAFF"): string {
  return role === "ADMIN" ? "Administrator" : "Staff";
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "??";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function SettingsNavItem({
  item,
  active,
  onClick,
}: {
  item: { key: Section; label: string };
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
        active
          ? "bg-surface-muted text-foreground"
          : "text-muted hover:bg-surface-muted/60 hover:text-foreground"
      )}
    >
      {/* Accent indicator bar for the selected section */}
      <span
        aria-hidden
        className={cn(
          "absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-accent transition-all duration-150",
          active ? "scale-y-100 opacity-100" : "scale-y-0 opacity-0"
        )}
      />
      <SectionIcon
        section={item.key}
        className={cn(
          "transition-colors duration-150",
          active ? "text-accent" : "text-subtle group-hover:text-muted"
        )}
      />
      <span className="truncate">{item.label}</span>
    </button>
  );
}

/* Mobile Account section selector — Meridian dropdown geometry, shared with the
   completed dropdown batches (settlements status filter, trash filters, …). */
const OPTION_HEIGHT = 44; // listbox row height
const LIST_PADDING = 8; // popup py-1 (top + bottom)
const LIST_BORDER = 2; // popup 1px border × 2 — `maxHeight` is border-box, so it must be budgeted
const LIST_GAP = 4; // trigger → popup spacing (mt-1 / mb-1)
const LIST_MAX_HEIGHT = 320; // cap for long lists; anything longer scrolls inside
const LIST_MIN_WIDTH = 190; // readable rows even on a narrow trigger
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
 * Custom Meridian dropdown for the mobile Account section selector. The native
 * <select> popped an OS/browser-rendered menu (Windows Chrome still draws the
 * legacy system list) that cannot be styled, so the trigger and its list are
 * drawn with Meridian surfaces instead.
 *
 * UI only: the same sections — same values, same labels, same order, with the
 * URL/current section as the displayed selection — are reported through
 * `onChange`, which is exactly the native select's change handler
 * (`setMobileSection`). The URL stays the source of truth: after back/forward
 * navigation the URL section re-commits, `pendingMobileSection` is dropped and
 * this trigger re-renders from the same `value` prop it always had — no stale
 * selection, no second state.
 *
 * The list is portalled to <body> and anchored to the viewport: the mobile
 * section panel reserves the first screen of the viewport and page ancestors
 * scroll, so a locally-positioned list could be cropped or left behind. The
 * list flips above the trigger only when that side really has more room and
 * scrolls internally when neither side fits.
 */
function AccountSectionSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
}: {
  id: string;
  value: Section;
  options: { key: Section; label: string }[];
  onChange: (value: Section) => void;
  ariaLabel: string;
}) {
  const listboxId = `${id}-listbox`;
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

  function select(nextValue: Section) {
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
        className="flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-edge bg-surface px-4 text-left text-sm font-medium text-foreground transition-colors duration-100 hover:border-edge-strong hover:bg-surface-muted focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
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
              className={cn(
                "fixed z-[60] overflow-y-auto overscroll-contain rounded-lg border border-edge bg-surface-raised py-1",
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
                    key={option.key}
                    id={`${listboxId}-option-${index}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={-1}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => select(option.key)}
                    className={cn(
                      "flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-sm transition-colors duration-100",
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

export interface AccountSettingsWorkspaceProps {
  profile: Profile;
  user: User;
  activity: AuditLogRow[];
  /** MFA context resolved server-side on the account page. */
  mfa: { enrolled: boolean; factorId: string | null; recoveryCodesRemaining: number };
  /**
   * Batch 4Z Phase 2: ADMIN-only "Add Staff" context. Present ONLY for
   * active ADMINs — a STAFF user never receives it and therefore never sees
   * the Add Staff section. The server, not the client, decides visibility.
   */
  inviteStaff?: { invitations: InvitationRow[]; appOrigin: string } | null;
}

export function AccountSettingsWorkspace({
  profile,
  user,
  activity,
  mfa,
  inviteStaff,
}: AccountSettingsWorkspaceProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const sectionId = useId();

  // Batch 4Z Phase 2: sections available to THIS user. The "Team" entry exists
  // only when the server supplied the ADMIN-only inviteStaff context.
  const SECTIONS = sectionsForWorkspace(inviteStaff !== null && inviteStaff !== undefined);

  const raw = searchParams.get("section");
  const section: Section =
    raw === "security" || raw === "activity" || raw === "preferences"
      ? raw
      : raw === "team" && inviteStaff
        ? raw
        : "account";

  // DESKTOP (>=1024px) section navigation — unchanged. It runs inside a React
  // transition (Next.js router.push navigations are transitions in the App
  // Router). Wrapping it in our own startTransition exposes real isPending
  // state tied to the actual navigation lifecycle — no artificial delays.
  // While pending, the previous section stays mounted (dimmed) so there is no
  // blank flash, and a slim accent indicator runs along the panel's top edge.
  // The mobile selector below deliberately does NOT use this path.
  const [isPending, startTransition] = useTransition();
  // Optimistic highlight: the sidebar marks the clicked section immediately,
  // before the (dynamic, server-rendered) payload commits. The target is
  // cleared during render as soon as the committed section catches up
  // (React's "adjusting state when props change" pattern — no effect needed).
  const [targetSection, setTargetSection] = useState<Section | null>(null);

  if (targetSection !== null && targetSection === section) {
    setTargetSection(null);
  }

  const setDesktopSection = useCallback(
    (s: Section) => {
      setTargetSection(s);
      startTransition(() => {
        router.push(sectionHref(s), { scroll: false });
      });
    },
    [router]
  );

  const activeSection: Section = targetSection ?? section;

  /* --- Mobile (<1024px): immediate, URL-independent section state ----------
     Mobile owns its selected section as plain local state, written
     synchronously by the selector's change handler — before, and independently
     of, any router work — so the panel swaps in the very same tick as the
     interaction: no fade, no slide, no transform, no dim, no pending state and
     no wait for router.push(), useSearchParams() or the server payload to
     commit. The URL is synchronized as a side effect only (deep links, reload,
     back/forward) and the override is dropped the moment the URL agrees, so
     external navigations always win again. */
  const [pendingMobileSection, setPendingMobileSection] = useState<Section | null>(null);

  if (pendingMobileSection !== null && pendingMobileSection === section) {
    setPendingMobileSection(null);
  }

  // What mobile must show right now: the outstanding local selection, else the
  // committed URL section (reload, direct link, back/forward, resize to mobile).
  const mobileSection: Section = pendingMobileSection ?? section;

  const setMobileSection = useCallback(
    (s: Section) => {
      // 1. Immediate UI state — an urgent update, flushed within this tick.
      setPendingMobileSection(s);
      // 2. Keep the shared desktop highlight consistent if the viewport widens
      //    mid-navigation (desktop rendering itself stays URL-driven).
      setTargetSection(s);
      // 3. URL synchronization only. Deliberately NOT wrapped in
      //    startTransition, so the mobile panel can never inherit a pending
      //    state, an aria-busy flag, the sweep indicator or a dim from the
      //    navigation lifecycle.
      router.push(sectionHref(s), { scroll: false });
    },
    [router]
  );

  // Breakpoint detection for the section-switching behavior: mobile
  // (<1024px) renders its own immediate selection, desktop (>=1024px) keeps
  // rendering the committed route section. Initialized to false so SSR and
  // hydration match; corrected after mount (visually a no-op — the initial
  // value selects the desktop branch, whose lg: entrance animation is inert
  // below 1024px — and no navigation is pending at that moment).
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setIsMobile(!mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Breakpoint split for everything below. Desktop (>=1024px) renders the
  // committed URL section exactly as before, including its pending dim, sweep
  // indicator and keyed entrance animation. Mobile (<1024px) renders its own
  // immediately-selected section in a wrapper that carries no animation, no
  // transition, no pending state and no changing key. The runtime branch is
  // what keeps the desktop classes off the mobile panel; the lg: utilities
  // further down stay as a second, CSS-side guard.
  const isDesktop = !isMobile;
  const panelSection: Section = isDesktop ? section : mobileSection;

  const lastLogin = user.last_sign_in_at ?? null;
  const createdAt = profile.created_at ?? user.created_at ?? null;

  return (
    /* Mobile (<1024px) switch stability — this is a layout fix, not an
       animation fix. The four sections have very different content heights
       (measured at 390px: 481 / 843 / 1207 / 709px), so rendering them in
       normal flow changed the panel's bottom edge, the document height and —
       whenever the page height crossed the viewport — the root scrollbar, in
       the same single commit frame as the content swap. The card's bottom edge
       could therefore snap up to 726px, and the scrollbar appearing or
       disappearing reflowed the entire page 15px narrower at that exact
       moment (documentElement.clientWidth 390 -> 375, panel width 358 -> 343).
       Reserving the first screen of the viewport for the mobile pane keeps the
       pane's bottom edge below the fold for every section and keeps the
       document taller than the viewport, so a switch only ever swaps the
       content in place and never moves the frame around it. Desktop
       (>=1024px) restores the original block layout verbatim
       (lg:block lg:min-h-0 lg:space-y-6), so the desktop sidebar, its pending
       dim and its entrance animation are untouched. */
    <div className="flex min-h-dvh w-full flex-col gap-6 pb-16 lg:block lg:min-h-0 lg:space-y-6">
      {/* Page heading */}
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Account Settings
        </h1>
        <p className="mt-0.5 text-sm text-muted">
          Your personal workspace and application preferences.
        </p>
      </div>

      {/* Settings workspace — desktop (sidebar) layout starts at the 1024px
          breakpoint, matching the Meridian AppShell and /settings pattern.
          Mobile: flex-1 lets this column take the height reserved by the root
          above, so the content pane below can fill the first screen. `flex-1`
          is inert on desktop, where the parent is a block container (lg:block)
          and this element is a flex row again. */}
      <div className="flex flex-1 flex-col gap-6 lg:flex-row">
        {/* Mobile section selector — Meridian dropdown. It is rendered only
            below the lg breakpoint, so its styling can never affect the
            desktop sidebar. Driven by the immediate mobile section state —
            never by the URL or by the navigation transition, so this control
            and the panel below always reflect the user's choice in the same
            tick — and reporting through the exact same setMobileSection
            handler the native select used. */}
        <div className="lg:hidden">
          <label
            htmlFor={`${sectionId}-select`}
            className="mb-1.5 block text-xs font-medium text-muted"
          >
            Section
          </label>
          <AccountSectionSelect
            id={`${sectionId}-select`}
            value={mobileSection}
            options={SECTIONS}
            onChange={setMobileSection}
            ariaLabel="Account section"
          />
        </div>

        {/* Desktop sidebar */}
        <nav
          aria-label="Settings"
          className="hidden w-56 shrink-0 lg:block"
        >
          <ul className="space-y-0.5">
            {SECTIONS.map((s) => (
              <li key={s.key}>
                <SettingsNavItem
                  item={s}
                  active={activeSection === s.key}
                  onClick={() => setDesktopSection(s.key)}
                />
              </li>
            ))}
          </ul>
        </nav>

        {/* Content — stable panel. Desktop (>=1024px) keeps its existing
            behavior: fade + slide-up entrance on each committed section
            change, and a dim + top sweep while the navigation is pending.
            Mobile (<1024px) has NO animation and no transition of any kind:
            the selected section renders immediately — no fade, no slide, no
            transform, no dim, no sweep, no spinner, no pending state, no keyed
            remount, and nothing that waits on the URL/server commit. */}
        <div
          className="relative min-h-[24rem] min-w-0 flex-1 rounded-lg border border-edge bg-surface p-5 sm:p-6"
          aria-busy={isDesktop && isPending ? true : undefined}
        >
          {/* The sweeping load bar is a desktop-only affordance. Mobile never
              renders it at all (not even hidden), so nothing can animate. */}
          {isDesktop && isPending ? (
            <div className="section-load-indicator hidden lg:block" aria-hidden />
          ) : null}
          {/* Section wrapper. Desktop keeps the keyed remount that replays its
              entrance animation; mobile uses one constant key so switching
              sections never remounts the wrapper — the section body is swapped
              in place, synchronously, with no animation and no blank frame. */}
          <div
            key={isDesktop ? section : MOBILE_PANEL_KEY}
            className={cn(
              // Section entrance animation is desktop-only (>=1024px): the
              // original .tab-panel fade + slide-up, replayed when the
              // committed section changes. Guarded both at runtime (isDesktop)
              // and in CSS (lg:), and never applied to the mobile panel.
              isDesktop &&
                "lg:animate-[fade-in_var(--duration-fast)_var(--ease-default),slide-up_var(--duration-fast)_var(--ease-default)]",
              isDesktop && "lg:transition-opacity lg:duration-150",
              // While the section navigation is pending: desktop keeps its
              // existing dim (opacity-50) and pointer blocking. Mobile gets
              // no pending visual state at all — the content is already
              // switched and fully interactive.
              isDesktop && isPending && "lg:pointer-events-none lg:select-none lg:opacity-50"
            )}
          >
            {panelSection === "account" && (
              <AccountSection
                profile={profile}
                user={user}
                createdAt={createdAt}
                lastLogin={lastLogin}
              />
            )}
            {panelSection === "security" && <SecuritySection email={user.email} recoveryEmail={profile.recovery_email} recoveryEmailVerifiedAt={profile.recovery_email_verified_at} mfa={mfa} />}
            {panelSection === "activity" && <ActivitySection rows={activity} />}
            {panelSection === "preferences" && <PreferencesSection />}
            {/* Batch 4Z Phase 2: ADMIN-only Add Staff section. Rendered only
                when the server passed the ADMIN-only context; STAFF never gets
                here because the section is absent from their SECTIONS list and
                the URL is re-validated against inviteStaff below. */}
            {panelSection === "team" && inviteStaff ? (
              <TeamSection invitations={inviteStaff.invitations} appOrigin={inviteStaff.appOrigin} />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section: Account                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Batch 4Z Phase 2: ADMIN-only "Team" section. Pure passthrough — every
 * mutation goes through the server actions → service → Phase 1 RPCs, which
 * derive company/role from the ADMIN's session, never from the browser.
 */
function TeamSection({
  invitations,
  appOrigin,
}: {
  invitations: InvitationRow[];
  appOrigin: string;
}) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Team</h2>
        <p className="mt-0.5 text-xs text-muted">
          Invite staff to your workspace. Staff accounts are created only through
          these ADMIN-issued invitations.
        </p>
      </div>
      <InviteStaffCard invitations={invitations} appOrigin={appOrigin} />
    </div>
  );
}

function AccountSection({
  profile,
  user,
  createdAt,
  lastLogin,
}: {
  profile: Profile;
  user: User;
  createdAt: string | null;
  lastLogin: string | null;
}) {
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(profile.full_name);
  const [displayPhone, setDisplayPhone] = useState(profile.phone ?? "");
  const [draftName, setDraftName] = useState(profile.full_name);
  const [draftPhone, setDraftPhone] = useState(profile.phone ?? "");
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; phone?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function openEdit() {
    setDraftName(displayName);
    setDraftPhone(displayPhone);
    setFieldErrors({});
    setSubmitError(null);
    setNotice(null);
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setFieldErrors({});
    setSubmitError(null);
    setNotice(null);
  }

  function handleSave() {
    // Client-side validation happens BEFORE the request is sent; the server
    // action re-validates as the authoritative check.
    const nameError = !draftName.trim()
      ? "Name is required."
      : draftName.trim().length > 200
        ? "Name must be at most 200 characters."
        : "";
    const phoneError = !draftPhone.trim()
      ? "Phone number is required."
      : draftPhone.trim().length > 30
        ? "Phone must be at most 30 characters."
        : "";
    const next = { name: nameError || undefined, phone: phoneError || undefined };
    setFieldErrors(next);
    if (nameError || phoneError) return;

    setSubmitError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await updateProfileAction({ fullName: draftName, phone: draftPhone });
      if (result.ok) {
        setDisplayName(result.data.fullName);
        setDisplayPhone(result.data.phone);
        setEditing(false);
        setFieldErrors({});
        setNotice("Your profile has been updated.");
      } else {
        setSubmitError(result.error.message);
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Account</h2>
          <p className="mt-0.5 text-xs text-muted">
            Your personal account information.
          </p>
        </div>
        {editing ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {/* Settings-owned touch targets: 44px on phones (live probe 53x32),
                desktop h-8 restored from sm up. Shared Button untouched. */}
            <Button type="button" variant="secondary" size="sm" onClick={cancelEdit} disabled={pending} className="min-h-11 sm:min-h-0">
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleSave}
              disabled={pending}
              aria-busy={pending}
              className="min-h-11 sm:min-h-0"
            >
              {pending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" size="sm" onClick={openEdit} className="min-h-11 sm:min-h-0">
            Edit
          </Button>
        )}
      </div>

      <div className="flex items-center gap-4 border-t border-edge pt-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-muted text-sm font-semibold text-foreground ring-1 ring-edge">
          {initials(displayName)}
        </div>
        <div className="min-w-0">
          {/* break-words contains synthetic 80-char unbroken tokens (live probe
              pushed doc overflow to 473px); truncate is kept for real names and
              only yields to wrapping when there is no break opportunity. */}
          <p className="truncate break-words text-base font-semibold text-foreground">
            {displayName}
          </p>
          <p className="break-words text-sm text-muted">{user.email ?? "\u2014"}</p>
          <span className="mt-1 inline-flex items-center rounded-md border border-edge-strong bg-surface-muted px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted">
            {roleLabel(profile.role)}
          </span>
        </div>
      </div>

      <AccountDetails
        name={editing ? draftName : displayName}
        email={user.email}
        phone={editing ? draftPhone : displayPhone}
        accountId={profile.id}
        createdAt={createdAt}
        lastLogin={lastLogin}
        editing={editing}
        disabled={pending}
        fieldErrors={fieldErrors}
        onNameChange={(v) => {
          setDraftName(v);
          if (fieldErrors.name) setFieldErrors((e) => ({ ...e, name: undefined }));
        }}
        onPhoneChange={(v) => {
          setDraftPhone(v);
          if (fieldErrors.phone) setFieldErrors((e) => ({ ...e, phone: undefined }));
        }}
      />

      {submitError ? (
        <p
          role="alert"
          aria-live="polite"
          className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          {submitError}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          aria-live="polite"
          className="rounded-md border border-success/30 bg-success-soft px-3 py-2 text-sm text-success"
        >
          {notice}
        </p>
      ) : null}
    </div>
  );
}

function AccountDetails({
  name,
  email,
  phone,
  accountId,
  createdAt,
  lastLogin,
  editing,
  disabled,
  fieldErrors,
  onNameChange,
  onPhoneChange,
}: {
  name: string;
  email: string | null | undefined;
  phone: string;
  accountId: string;
  createdAt: string | null | undefined;
  lastLogin: string | null | undefined;
  editing: boolean;
  disabled: boolean;
  fieldErrors: { name?: string; phone?: string };
  onNameChange: (v: string) => void;
  onPhoneChange: (v: string) => void;
}) {
  const { formatDateTime } = useUserDateFormatter();

  if (editing) {
    return (
      <div className="space-y-4">
        <Field label="Name" htmlFor="account-name" error={fieldErrors.name}>
          <Input
            id="account-name"
            name="fullName"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            disabled={disabled}
            autoComplete="name"
            maxLength={200}
            aria-invalid={fieldErrors.name ? true : undefined}
          />
        </Field>
        <Field label="Phone" htmlFor="account-phone" error={fieldErrors.phone}>
          <Input
            id="account-phone"
            name="phone"
            value={phone}
            onChange={(e) => onPhoneChange(e.target.value)}
            disabled={disabled}
            autoComplete="tel"
            maxLength={30}
            aria-invalid={fieldErrors.phone ? true : undefined}
          />
        </Field>

        {/* Read-only fields stay read-only in edit mode */}
        <dl className="grid grid-cols-1 gap-y-0.5 pt-1 sm:grid-cols-2 sm:gap-x-8">
          <AccountDetailRow label="Email" value={email ?? "\u2014"} />
          <AccountDetailRow
            label="Account ID"
            value={<span className="font-mono text-[12px]">{accountId}</span>}
          />
          <AccountDetailRow
            label="Created"
            value={createdAt ? formatDateTime(createdAt) : "\u2014"}
          />
          <AccountDetailRow
            label="Last login"
            value={lastLogin ? formatDateTime(lastLogin) : "\u2014"}
          />
        </dl>
      </div>
    );
  }

  const rows: { label: string; value: React.ReactNode }[] = [
    { label: "Name", value: name },
    { label: "Email", value: email ?? "\u2014" },
    { label: "Phone", value: phone || "\u2014" },
    {
      label: "Account ID",
      value: <span className="font-mono text-[12px]">{accountId}</span>,
    },
    {
      label: "Created",
      value: createdAt ? formatDateTime(createdAt) : "\u2014",
    },
    {
      label: "Last login",
      value: lastLogin ? formatDateTime(lastLogin) : "\u2014",
    },
  ];

  return (
    <dl className="grid grid-cols-1 gap-y-0.5 sm:grid-cols-2 sm:gap-x-8">
      {rows.map((row) => (
        <AccountDetailRow key={row.label} label={row.label} value={row.value} />
      ))}
    </dl>
  );
}

function AccountDetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 border-t border-edge py-2.5 first:border-t-0 first:pt-0 sm:flex-col sm:items-start sm:justify-start sm:gap-0 sm:border-t-0 sm:py-2.5">
      <dt className="shrink-0 text-xs font-medium uppercase tracking-wide text-muted">
        {label}
      </dt>
      {/* min-w-0 + break-words: long emails / UUID account ids wrap instead of
          forcing the flex row wider than a 320px viewport. */}
      <dd className="min-w-0 break-words text-right text-sm text-foreground sm:text-left">{value}</dd>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section: Privacy & Security                                               */
/* -------------------------------------------------------------------------- */

/* Local stroke-style icons matching the application's Meridian icon set. */
function KeyIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="h-[18px] w-[18px]"
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z"
      />
    </svg>
  );
}

function DevicesIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="h-[18px] w-[18px]"
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25"
      />
    </svg>
  );
}

function MailIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="h-[18px] w-[18px]"
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75"
      />
    </svg>
  );
}

function ArrowIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className={className}
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M17.25 8.25L21 12m0 0l-3.75 3.75M21 12H3"
      />
    </svg>
  );
}

/** Compact, visually distinct security option card used across Privacy & Security. */
function SecurityCard({
  icon,
  title,
  description,
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-[10px] border border-edge-soft bg-surface-raised">
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-edge-soft bg-surface-muted text-accent">
            {icon}
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p>
          </div>
        </div>
        {action ? <div className="shrink-0 sm:justify-self-end">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * Recovery Email — shown when no verified recovery email exists.
 */
function RecoveryEmailNotConfigured() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="space-y-1.5 rounded-md border border-edge bg-surface px-3 py-3 text-xs text-muted"
    >
      <p className="font-medium text-foreground">Recovery email is not configured yet.</p>
      <p>
        Add a recovery email to help regain access if you lose access to your primary email.
      </p>
    </div>
  );
}


function SecuritySection({
  email,
  recoveryEmail,
  recoveryEmailVerifiedAt,
  mfa,
}: {
  email?: string | null;
  recoveryEmail?: string | null;
  recoveryEmailVerifiedAt?: string | null;
  mfa: { enrolled: boolean; factorId: string | null; recoveryCodesRemaining: number };
}) {
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Privacy & Security</h2>
        <p className="mt-0.5 text-xs text-muted">
          Manage your password, sessions, and account recovery.
        </p>
      </div>

      <div className="space-y-3">
        {/* Password */}
        <SecurityCard
          icon={<KeyIcon />}
          title="Change password"
          description="Update your password securely. A verification link will be sent to your current email address before the new password takes effect."
          action={
            !passwordOpen ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setPasswordOpen(true)}
              >
                Change password
                <ArrowIcon />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPasswordOpen(false)}
              >
                Cancel
              </Button>
            )
          }
        >
          {passwordOpen ? (
            <div className="border-t border-edge-soft px-4 py-4 sm:px-5">
              <ChangePasswordForm email={email} />
            </div>
          ) : null}
        </SecurityCard>

        {/* Two-factor authentication (MFA) */}
        <MfaSecurityCard
          enrolled={mfa.enrolled}
          factorId={mfa.factorId}
          recoveryCodesRemaining={mfa.recoveryCodesRemaining}
        />

        {/* Sessions */}
        <SecurityCard
          icon={<DevicesIcon />}
          title="Active sessions"
          description="Sign out of all other devices. This device stays signed in."
          action={<SignOutOtherSessionsButton />}
        />

        {/* Recovery email */}
        <SecurityCard
          icon={<MailIcon />}
          title="Recovery email"
          description="Connect a recovery email to help recover your account if access to your primary email is lost."
          action={
            !recoveryOpen ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setRecoveryOpen(true)}
              >
                Add recovery email
                <ArrowIcon />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRecoveryOpen(false)}
              >
                Close
              </Button>
            )
          }
        >
          {recoveryOpen ? (
            <div className="border-t border-edge-soft px-4 py-4 sm:px-5">
              <RecoveryEmailForm
                primaryEmail={email}
                verifiedEmail={recoveryEmail}
                verifiedAt={recoveryEmailVerifiedAt}
                onClose={() => setRecoveryOpen(false)}
              />
            </div>
          ) : (
            <div className="border-t border-edge-soft px-4 py-4 sm:px-5">
              <RecoveryEmailNotConfigured />
            </div>
          )}
        </SecurityCard>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section: Activity                                                         */
/* -------------------------------------------------------------------------- */

function ActivitySection({ rows }: { rows: AuditLogRow[] }) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Activity</h2>
        <p className="mt-0.5 text-xs text-muted">
          Your recent activity in this workspace.
        </p>
      </div>

      <div className="border-t border-edge pt-4">
        <ActivityTimeline rows={rows} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section: Preferences                                                      */
/* -------------------------------------------------------------------------- */

function PreferencesSection() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Preferences</h2>
        <p className="mt-0.5 text-xs text-muted">
          Customize how this application looks and displays information.
        </p>
      </div>

      <div className="border-t border-edge pt-4">
        <PreferencesPanel />
      </div>
    </div>
  );
}
