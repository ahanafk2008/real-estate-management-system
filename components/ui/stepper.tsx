"use client";

import { useId, useState } from "react";

import { cn } from "@/utils/format";

function StepBadge({ state, index }: { state: "done" | "active" | "todo"; index: number }) {
  return (
    <span
      className={cn(
        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
        state === "done" && "border-accent bg-accent text-accent-foreground",
        state === "active" && "border-accent bg-surface text-foreground",
        state === "todo" && "border-edge-strong bg-surface text-subtle"
      )}
      aria-hidden="true"
    >
      {state === "done" ? (
        <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden>
          <path
            fillRule="evenodd"
            d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
            clipRule="evenodd"
          />
        </svg>
      ) : (
        index + 1
      )}
    </span>
  );
}

function StepLabel({ state, label }: { state: "done" | "active" | "todo"; label: string }) {
  return (
    <span
      className={cn(
        "min-w-0 flex-1 text-sm font-medium",
        state === "active" ? "text-foreground" : state === "done" ? "text-muted" : "text-subtle"
      )}
    >
      {label}
    </span>
  );
}

function stepState(i: number, current: number): "done" | "active" | "todo" {
  if (i < current) return "done";
  if (i === current) return "active";
  return "todo";
}

export function Stepper({
  steps,
  current,
  onStepClick,
  isStepClickable,
}: {
  steps: string[];
  current: number;
  /** Optional navigation callback (e.g. wizard `setStep`). When omitted, rows stay static. */
  onStepClick?: (index: number) => void;
  /** Optional guard deciding which rows are clickable. Defaults to `i <= current` (backward-only). */
  isStepClickable?: (index: number) => boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const safeCurrent = Math.min(Math.max(current, 0), steps.length - 1);
  const activeStep = steps[safeCurrent] ?? "";
  const activeState = stepState(safeCurrent, safeCurrent);
  const interactive = typeof onStepClick === "function";
  function clickable(i: number): boolean {
    if (!interactive) return false;
    if (isStepClickable) return isStepClickable(i);
    return i <= safeCurrent;
  }
  function handleStepClick(i: number) {
    // Forward gating lives in `clickable` (wizard: `i <= step`), so an
    // unreachable row never navigates: no forward jump can bypass a step.
    if (!clickable(i)) return;
    onStepClick?.(i);
    // Collapse after navigation; disclosure toggle stays a separate action.
    setExpanded(false);
  }

  return (
    <div className="min-w-0">
      {/* Mobile: compact expandable disclosure. No horizontal scrolling. */}
      <div className="sm:hidden">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-label={`Step ${safeCurrent + 1} of ${steps.length}: ${activeStep}. ${
            expanded ? "Collapse" : "Expand"
          } step list.`}
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full min-w-0 items-center gap-2 rounded-md border border-edge bg-surface px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <StepBadge state={activeState} index={safeCurrent} />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{activeStep}</span>
          <span className="shrink-0 text-xs font-medium text-subtle" aria-hidden="true">
            {safeCurrent + 1} of {steps.length}
          </span>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={cn("h-4 w-4 shrink-0 text-muted transition-transform", expanded && "rotate-180")}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        {expanded ? (
          <ol id={listId} className="mt-2 space-y-1 rounded-md border border-edge bg-surface p-2">
            {steps.map((step, i) => {
              const state = stepState(i, safeCurrent);
              const isCurrent = i === safeCurrent;
              const canClick = clickable(i);
              const isUnavailable = interactive && !canClick;
              const rowInner = (
                <>
                  <StepBadge state={state} index={i} />
                  <StepLabel state={state} label={step} />
                  {state === "done" ? (
                    <span className="sr-only">(completed)</span>
                  ) : state === "active" ? (
                    <span className="sr-only">(current step)</span>
                  ) : null}
                  {isUnavailable ? (
                    <>
                      <span className="shrink-0 text-xs font-medium text-subtle" aria-hidden="true">
                        unavailable
                      </span>
                      <span className="sr-only">(unavailable)</span>
                    </>
                  ) : null}
                </>
              );
              if (!interactive) {
                return (
                  <li
                    key={step}
                    aria-current={isCurrent ? "step" : undefined}
                    className={cn(
                      "flex min-w-0 items-center gap-2 rounded px-2 py-2",
                      isCurrent && "bg-surface-muted"
                    )}
                  >
                    {rowInner}
                  </li>
                );
              }
              return (
                <li key={step}>
                  <button
                    type="button"
                    disabled={!canClick}
                    aria-current={isCurrent ? "step" : undefined}
                    aria-label={
                      isCurrent
                        ? `Step ${i + 1} of ${steps.length}: ${step} (current step)`
                        : canClick
                          ? `Go to step ${i + 1} of ${steps.length}: ${step}`
                          : `Step ${i + 1} of ${steps.length}: ${step} (unavailable)`
                    }
                    onClick={() => handleStepClick(i)}
                    className={cn(
                      "flex w-full min-w-0 items-center gap-2 rounded px-2 py-2 text-left transition-colors",
                      // Hover / focus affordances exist only where a tap really
                      // navigates: unavailable rows stay inert (no hover, no ring).
                      canClick
                        ? "cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        : "cursor-not-allowed opacity-70",
                      isCurrent && "bg-surface-muted",
                      canClick && !isCurrent && "hover:bg-surface-muted"
                    )}
                  >
                    {rowInner}
                  </button>
                </li>
              );
            })}
          </ol>
        ) : null}
      </div>

      {/* Desktop: existing horizontal presentation, unchanged. */}
      <ol className="hidden items-center gap-1.5 overflow-x-auto pb-1 sm:flex">
        {steps.map((step, i) => {
          const state = stepState(i, current);
          return (
            <li key={step} className="flex shrink-0 items-center gap-1.5">
              <StepBadge state={state} index={i} />
              <span
                className={cn(
                  "text-xs font-medium",
                  state === "active" ? "text-foreground" : state === "done" ? "text-muted" : "text-subtle"
                )}
              >
                {step}
              </span>
              {i < steps.length - 1 ? <span className="mx-1 h-px w-4 bg-edge-strong" aria-hidden /> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
