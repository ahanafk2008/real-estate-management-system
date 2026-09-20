"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { propertyCreateAction } from "@/app/actions/property";
import type { ActionResult } from "@/lib/server/errors";
import type { ProjectRow } from "@/lib/repositories/project.repository";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea, ActionError } from "@/components/ui/input";

const initialState: ActionResult<{ propertyId: string }> = { ok: false, error: { code: "VALIDATION", message: "" } };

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
const OPTION_HEIGHT = 44;
const LIST_MAX_HEIGHT = 264;

/**
 * Custom Meridian dropdown: accessible button trigger + listbox popover.
 * Same proven pattern as the BMR wizard Project selector. Pure UI only —
 * the chosen value is reported back via `onChange`; the form submits it
 * through a hidden input so the payload is identical to a native select.
 */
function MeridianSelect({
  id,
  options,
  value,
  onChange,
  placeholder,
  ariaLabel,
  listboxLabel,
}: {
  id: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  listboxLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [dropUp, setDropUp] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const selected = options.find((o) => o.value === value) ?? null;

  function openDropdown() {
    if (options.length === 0) return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      const popupHeight = Math.min(options.length * OPTION_HEIGHT + 8, LIST_MAX_HEIGHT) + 12;
      const spaceBelow = window.innerHeight - rect.bottom;
      setDropUp(spaceBelow < popupHeight && rect.top > popupHeight);
    }
    const currentIndex = options.findIndex((o) => o.value === value);
    setActiveIndex(currentIndex >= 0 ? currentIndex : 0);
    setOpen(true);
  }

  function closeDropdown(refocus = false) {
    setOpen(false);
    setActiveIndex(-1);
    if (refocus) buttonRef.current?.focus();
  }

  function select(optionValue: string) {
    onChange(optionValue);
    closeDropdown(true);
  }

  function handleTriggerKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openDropdown();
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, options.length - 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
        break;
      case "Home":
        e.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        e.preventDefault();
        setActiveIndex(options.length - 1);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        if (activeIndex >= 0 && activeIndex < options.length) select(options[activeIndex].value);
        break;
      case "Escape":
        e.preventDefault();
        closeDropdown(true);
        break;
      case "Tab":
        setOpen(false);
        setActiveIndex(-1);
        break;
    }
  }

  // Close on outside pointer press (mousedown/touchstart) while open.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Keep the active option visible inside the scrolling list.
  useEffect(() => {
    if (!open || activeIndex < 0 || !listRef.current) return;
    listRef.current
      .querySelector(`[data-option-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        ref={buttonRef}
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
        onClick={() => (open ? closeDropdown(false) : openDropdown())}
        onKeyDown={handleTriggerKeyDown}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-[7px] border border-edge bg-surface px-3 text-left text-[13px] transition-colors duration-100 hover:border-edge-strong hover:bg-surface-muted focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent sm:h-[42px]"
      >
        <span className={selected ? "truncate text-foreground" : "truncate text-subtle"}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDownIcon
          className={`h-3.5 w-3.5 shrink-0 text-subtle transition-transform duration-100 ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open ? (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={listboxLabel}
          className={`absolute left-0 z-40 w-full max-h-[264px] overflow-y-auto rounded-[7px] border border-edge bg-surface py-1 shadow-lg motion-safe:animate-[slide-up_120ms_var(--ease-default)] ${
            dropUp ? "bottom-full mb-1" : "top-full mt-1"
          }`}
        >
          {options.map((o, i) => {
            const isSelected = o.value === value;
            const isActive = i === activeIndex;
            return (
              <button
                key={o.value}
                id={`${listboxId}-option-${i}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-option-index={i}
                tabIndex={-1}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => select(o.value)}
                className={`flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] transition-colors duration-100 ${
                  isActive ? "bg-accent-wash text-foreground" : "text-foreground hover:bg-surface-muted"
                }`}
              >
                <span className="truncate">{o.label}</span>
                {isSelected ? <CheckIcon className="h-3.5 w-3.5 shrink-0 text-accent" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

const STATUS_OPTIONS = [
  { value: "AVAILABLE", label: "AVAILABLE" },
  { value: "BOOKED", label: "BOOKED" },
  { value: "SOLD", label: "SOLD" },
];

export default function PropertyForm({ projects }: { projects: ProjectRow[] }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(propertyCreateAction, initialState);
  const projectSelectId = useId();
  const statusSelectId = useId();
  const [projectId, setProjectId] = useState("");
  const [status, setStatus] = useState("AVAILABLE");
  const [projectError, setProjectError] = useState<string | null>(null);

  useEffect(() => {
    if (state?.ok) {
      router.push("/properties");
    }
  }, [state, router]);

  const errorMessage = state && !state.ok ? (state.error?.message ?? null) : null;

  return (
    <form
      action={formAction}
      className="space-y-4"
      onSubmit={(e) => {
        // Preserve the client-side "required" behavior of the former native select.
        if (!projectId) {
          e.preventDefault();
          setProjectError("Project is required");
          return;
        }
        setProjectError(null);
      }}
    >
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="status" value={status} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Project *" htmlFor={projectSelectId} error={projectError} className="sm:col-span-2">
          <MeridianSelect
            id={projectSelectId}
            ariaLabel="Project"
            listboxLabel="Project options"
            placeholder="Select a project…"
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
            value={projectId}
            onChange={setProjectId}
          />
        </Field>
        <Field label="Plot / property number *" error={errorMessage}>
          <Input name="plotNumber" required maxLength={100} />
        </Field>
        <Field label="Status *" htmlFor={statusSelectId}>
          <MeridianSelect
            id={statusSelectId}
            ariaLabel="Status"
            listboxLabel="Status options"
            placeholder="AVAILABLE"
            options={STATUS_OPTIONS}
            value={status}
            onChange={setStatus}
          />
        </Field>
        <Field label="Size">
          <Input name="size" type="number" min="0" step="0.01" />
        </Field>
        <Field label="Size unit" hint="e.g. katha, decimal">
          <Input name="sizeUnit" maxLength={50} />
        </Field>
        <Field label="Price *" hint="Base price for this plot">
          <Input name="price" type="number" min="0" step="0.01" required />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea name="notes" maxLength={1000} />
        </Field>
      </div>
      <ActionError error={errorMessage} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Create Property"}
        </Button>
      </div>
    </form>
  );
}