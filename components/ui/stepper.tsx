"use client";

import { cn } from "@/utils/format";

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex items-center gap-1.5 overflow-x-auto pb-1">
      {steps.map((step, i) => {
        const state = i < current ? "done" : i === current ? "active" : "todo";
        return (
          <li key={step} className="flex shrink-0 items-center gap-1.5">
            <span
              className={cn(
                "flex h-6 w-6 items-center justify-center rounded-full border text-xs font-semibold",
                state === "done" && "border-accent bg-accent text-accent-foreground",
                state === "active" && "border-accent bg-surface text-foreground",
                state === "todo" && "border-edge-strong bg-surface text-subtle"
              )}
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
                i + 1
              )}
            </span>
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
  );
}
