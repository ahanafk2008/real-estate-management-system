"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { useActionState } from "react";
import { projectCreateAction, projectUpdateAction } from "@/app/actions/project";
import type { ActionResult } from "@/lib/server/errors";
import type { ProjectStatus } from "@/lib/supabase/types";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";
import { cn } from "@/utils/format";

export interface ProjectFormValue {
  id: string;
  name: string;
  location: string | null;
  status: ProjectStatus;
}

const initialState: ActionResult<{ projectId: string }> = {
  ok: false,
  error: { code: "VALIDATION", message: "" },
};

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: "ACTIVE", label: "ACTIVE" },
  { value: "ARCHIVED", label: "ARCHIVED" },
];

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
 * Custom Meridian dropdown for the project "Status" field.
 * A native <select> pops an OS/browser-rendered menu that cannot be styled, so
 * the trigger and its list are drawn with Meridian surfaces instead. UI only:
 * the same "ACTIVE" / "ARCHIVED" values are reported through `onChange` and
 * mirrored into a hidden input (`name="status"`), so the server action receives
 * exactly what the native select used to submit.
 */
function ProjectStatusSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopupCoords | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedIndex = Math.max(
    0,
    STATUS_OPTIONS.findIndex((option) => option.value === value)
  );

  /* The list is portalled to <body> and anchored to the viewport, so no
     clipping ancestor can crop it: the dialog body scrolls (overflow-y-auto)
     and the dialog panel is both transformed and overflow-hidden, either of
     which would otherwise squash a locally-positioned list to a couple of
     rows. Space is measured on the trigger so the list only flips above it
     when that side really has more room, and it never exceeds that side's
     usable height — measured while opening, so the first paint is already
     positioned. */
  const measure = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    /* Border-box: the 1px top/bottom borders live inside `maxHeight`, so a
       budget that only counts rows + padding overflows by 2px and paints a
       scrollbar on a list that already fits. */
    const chrome = LIST_PADDING + LIST_BORDER;
    const needed = STATUS_OPTIONS.length * OPTION_HEIGHT + chrome;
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
     dialog, which listens for Escape on the document, stays open while the
     list is dismissed. */
  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      event.stopPropagation();
      /* React's synthetic stopPropagation() only affects React's own
         delegation; the native Escape keypress still bubbles to the
         document, where the enclosing sheet/dialog closes itself. In the
         App Router React delegates from `document` — the same node the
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
      setActiveIndex((index) =>
        Math.min(Math.max(index + step, 0), STATUS_OPTIONS.length - 1)
      );
      return;
    }
    if ((event.key === "Home" || event.key === "End") && open) {
      event.preventDefault();
      setActiveIndex(event.key === "Home" ? 0 : STATUS_OPTIONS.length - 1);
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && open) {
      // Selects the highlighted row. Prevented so the trigger's click handler
      // does not immediately re-open the list.
      event.preventDefault();
      const option = STATUS_OPTIONS[activeIndex];
      if (option) select(option.value);
    }
    // Enter/Space while closed fall through to the trigger's native click.
  }

  // Outside pointer press closes the list (the dialog keeps its own behavior).
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      /* The list lives in a portal, so it is not inside containerRef. */
      if (containerRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      closeDropdown(false);
    }
    /* Capture phase so scrolling of any ancestor — the dialog body, the page —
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
     scrolled — scrollIntoView would also drag the dialog it is anchored to. */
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
        aria-label="Status"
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
        <span className="truncate">{STATUS_OPTIONS[selectedIndex].label}</span>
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
              aria-label="Status options"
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
              {STATUS_OPTIONS.map((option, index) => {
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

/**
 * Field-level owner of the selected status. Kept as a child of the form so it
 * unmounts with the dialog (CenteredDialog returns null when closed) and
 * remounts fresh on the next open — mirroring the uncontrolled native select,
 * whose DOM (and thus its value) was discarded when the dialog closed. The
 * hidden input is what the server action reads as `name="status"`; the custom
 * trigger above is visual/interactive only and submits nothing natively.
 */
function StatusField({ initial }: { initial: string }) {
  const [status, setStatus] = useState(initial);
  return (
    <>
      <input type="hidden" name="status" value={status} />
      <ProjectStatusSelect value={status} onChange={setStatus} />
    </>
  );
}

function ProjectSheet({
  project,
  open,
  onClose,
}: {
  project?: ProjectFormValue;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(
    project ? projectUpdateAction : projectCreateAction,
    initialState
  );
  const errorMessage = state && !state.ok ? (state.error?.message ?? null) : null;

  useEffect(() => {
    if (state.ok) {
      onClose();
      router.refresh();
    }
  }, [state, onClose, router]);

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      maxWidth="max-w-lg"
      title={project ? "Edit project" : "New project"}
      footer={
        <>
          {/* Mobile D4: the Meridian 44px bar below sm; sm:min-h-0 restores
              the exact desktop density (customer-edit/property-edit pattern). */}
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={pending}
            className="min-h-11 sm:min-h-0"
          >
            Cancel
          </Button>
          <Button type="submit" form="project-form" disabled={pending} className="min-h-11 sm:min-h-0">
            {project ? "Save" : "Create"}
          </Button>
        </>
      }
    >
      <form id="project-form" action={formAction} className="space-y-4">
        {project ? <input type="hidden" name="id" value={project.id} /> : null}
        <Field label="Name" error={errorMessage}>
          <Input name="name" maxLength={200} required defaultValue={project?.name ?? ""} />
        </Field>
        <Field label="Location">
          <Input name="location" maxLength={200} defaultValue={project?.location ?? ""} />
        </Field>
        <Field label="Status">
          <StatusField initial={project?.status ?? "ACTIVE"} />
        </Field>
        <ActionError error={errorMessage} />
      </form>
    </CenteredDialog>
  );
}

export function ProjectCreateButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* Mobile D4: 44px bar below sm; sm:min-h-0 keeps desktop 32px density. */}
      <Button size="sm" onClick={() => setOpen(true)} className="min-h-11 sm:min-h-0">
        New Project
      </Button>
      <ProjectSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function ProjectEditButton({ project }: { project: ProjectFormValue }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* Mobile D4: 44px bar below sm; sm:min-h-0 keeps desktop 32px density. */}
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)} className="min-h-11 sm:min-h-0">
        Edit
      </Button>
      <ProjectSheet project={project} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
