"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { bmrCreateAction } from "@/app/actions/bmr";
import { searchCustomersAction } from "@/app/actions/search";
import type { ProjectRow } from "@/lib/repositories/project.repository";
import type { ActionResult } from "@/lib/server/errors";
import { Stepper } from "@/components/ui/stepper";
import { Button } from "@/components/ui/button";
import { Field, Input, ActionError } from "@/components/ui/input";
import { formatTaka } from "@/utils/format";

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

const PLACEHOLDER = "Select project…";
const OPTION_HEIGHT = 44;
const LIST_MAX_HEIGHT = 264;

/**
 * Custom Meridian dropdown for the BMR wizard "Project" field.
 * Replaces the native <select> with an accessible button + listbox popover.
 * Pure UI: it only reports the chosen project id back via `onChange`.
 */
function ProjectSelect({
  id,
  projects,
  value,
  onChange,
}: {
  id: string;
  projects: ProjectRow[];
  value: string;
  onChange: (projectId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [dropUp, setDropUp] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const selected = projects.find((p) => p.id === value) ?? null;

  function openDropdown() {
    if (projects.length === 0) return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      const popupHeight = Math.min(projects.length * OPTION_HEIGHT + 8, LIST_MAX_HEIGHT) + 12;
      const spaceBelow = window.innerHeight - rect.bottom;
      setDropUp(spaceBelow < popupHeight && rect.top > popupHeight);
    }
    const currentIndex = projects.findIndex((p) => p.id === value);
    setActiveIndex(currentIndex >= 0 ? currentIndex : 0);
    setOpen(true);
  }

  function closeDropdown(refocus = false) {
    setOpen(false);
    setActiveIndex(-1);
    if (refocus) buttonRef.current?.focus();
  }

  function select(projectId: string) {
    onChange(projectId);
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
        setActiveIndex((i) => Math.min(i + 1, projects.length - 1));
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
        setActiveIndex(projects.length - 1);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        if (activeIndex >= 0 && activeIndex < projects.length) select(projects[activeIndex].id);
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
        aria-label="Project"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
        onClick={() => (open ? closeDropdown(false) : openDropdown())}
        onKeyDown={handleTriggerKeyDown}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-[7px] border border-edge bg-surface px-3 text-left text-[13px] transition-colors duration-100 hover:border-edge-strong focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent sm:h-[42px]"
      >
        <span className={selected ? "truncate text-foreground" : "truncate text-subtle"}>
          {selected ? selected.name : PLACEHOLDER}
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
          aria-label="Project options"
          className={`absolute left-0 z-40 w-full max-h-[264px] overflow-y-auto rounded-[7px] border border-edge bg-surface py-1 shadow-lg motion-safe:animate-[slide-up_120ms_var(--ease-default)] ${
            dropUp ? "bottom-full mb-1" : "top-full mt-1"
          }`}
        >
          {projects.map((p, i) => {
            const isSelected = p.id === value;
            const isActive = i === activeIndex;
            return (
              <button
                key={p.id}
                id={`${listboxId}-option-${i}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-option-index={i}
                tabIndex={-1}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => select(p.id)}
                className={`flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] transition-colors duration-100 ${
                  isActive ? "bg-accent-wash text-foreground" : "text-foreground hover:bg-surface-muted"
                }`}
              >
                <span className="truncate">{p.name}</span>
                {isSelected ? <CheckIcon className="h-3.5 w-3.5 shrink-0 text-accent" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function CreateBmrWizard({
  projects,
  initialCustomer,
}: {
  projects: ProjectRow[];
  initialCustomer?: { id: string; full_name: string };
}) {
  const router = useRouter();
  const projectSelectId = useId();
  const [step, setStep] = useState(0);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerResults, setCustomerResults] = useState<{ id: string; full_name: string; phone: string | null }[]>([]);
  const [searching, setSearching] = useState(false);
  const [customer, setCustomer] = useState<{ id: string; full_name: string } | null>(initialCustomer ?? null);
  const [projectId, setProjectId] = useState("");
  const [installmentAmount, setInstallmentAmount] = useState("");
  const [bmrNumber, setBmrNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const steps = ["Customer", "Project & installment", "Review"];
  const amount = Number(installmentAmount) || 0;
  const project = projects.find((p) => p.id === projectId);

  async function searchCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!customerQuery.trim()) return;
    setSearching(true);
    setError(null);
    const result = await searchCustomersAction(customerQuery.trim(), { pageSize: 8 });
    if (!result.ok) {
      setSearching(false);
      setError(result.error.message);
      return;
    }
    setCustomerResults(result.data);
    setSearching(false);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    const result: ActionResult<{ bmrId: string }> = await bmrCreateAction({
      customerId: customer!.id,
      projectId,
      installmentAmount: String(amount),
      bmrNumber,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    router.push(`/bmrs/${result.data.bmrId}`);
  }

  return (
    <div className="rounded-lg border border-edge bg-surface p-5">
      <Stepper steps={steps} current={step} />

      <div className="mt-6">
        {step === 0 ? (
          <div className="space-y-3">
            {customer ? (
              <div className="flex items-center justify-between rounded-md border border-edge px-4 py-3">
                <div>
                  <p className="font-semibold text-foreground">{customer.full_name}</p>
                </div>
                <button type="button" className="text-xs text-muted underline underline-offset-4 hover:text-foreground" onClick={() => setCustomer(null)}>
                  Change
                </button>
              </div>
            ) : (
              <>
                <form onSubmit={searchCustomer} className="flex gap-2">
                  <Field label="Find customer" className="flex-1">
                    <Input
                      placeholder="Name, phone or ID"
                      value={customerQuery}
                      onChange={(e) => setCustomerQuery(e.target.value)}
                    />
                  </Field>
                  <Button type="submit" variant="secondary" className="mt-6 min-h-11 sm:min-h-0" disabled={searching}>
                    {searching ? "Searching…" : "Find"}
                  </Button>
                </form>
                {customerResults.length > 0 ? (
                  <ul className="divide-y divide-edge rounded-md border border-edge">
                    {customerResults.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => setCustomer({ id: c.id, full_name: c.full_name })}
                          className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm hover:bg-surface-muted"
                        >
                          <span className="font-semibold text-foreground">{c.full_name}</span>
                          <span className="text-xs text-muted">{c.phone ?? "—"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Project *" htmlFor={projectSelectId}>
              <ProjectSelect id={projectSelectId} projects={projects} value={projectId} onChange={setProjectId} />
            </Field>
            <Field label="Installment amount (৳) *">
              <Input type="number" min="0.01" step="0.01" value={installmentAmount} onChange={(e) => setInstallmentAmount(e.target.value)} placeholder="0.00" />
            </Field>
            <Field label="BMR number" hint="Optional — leave blank to allocate the next number">
              <Input value={bmrNumber} onChange={(e) => setBmrNumber(e.target.value)} maxLength={50} placeholder="e.g. 315/1908" />
            </Field>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="rounded-md border border-edge">
            <div className="border-b border-edge px-4 py-2.5 text-sm">
              <span className="text-muted">Customer </span>
              <span className="font-semibold text-foreground">{customer?.full_name}</span>
            </div>
            <div className="border-b border-edge px-4 py-2.5 text-sm">
              <span className="text-muted">Project </span>
              <span className="font-semibold text-foreground">{project?.name ?? "—"}</span>
            </div>
            <div className="px-4 py-2.5 text-sm">
              <span className="text-muted">Installment amount </span>
              <span className="font-semibold tabular-nums text-foreground">{formatTaka(amount)}</span>
            </div>
            <div className="border-t border-edge px-4 py-2.5 text-sm">
              <span className="text-muted">BMR number </span>
              <span className="font-mono font-semibold text-foreground">{bmrNumber.trim() || "Auto"}</span>
            </div>
          </div>
        ) : null}
      </div>

      <ActionError error={error} />
      <div className="mt-6 flex items-center justify-between border-t border-edge pt-4">
        <Button type="button" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => (step === 0 ? router.back() : setStep(step - 1))}>
          {step === 0 ? "Back" : "Previous"}
        </Button>
        {step < 2 ? (
          <Button
            type="button"
            className="min-h-11 sm:min-h-0"
            onClick={() => setStep(step + 1)}
            disabled={(step === 0 && !customer) || (step === 1 && (!projectId || amount <= 0))}
          >
            Continue
          </Button>
        ) : (
          <Button type="button" className="min-h-11 sm:min-h-0" onClick={submit} disabled={busy}>
            {busy ? "Creating…" : "Create BMR"}
          </Button>
        )}
      </div>
    </div>
  );
}