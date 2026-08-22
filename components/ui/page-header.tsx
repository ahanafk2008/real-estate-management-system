"use client";

import Link from "next/link";
import { cn } from "@/utils/format";

export function PageHeader({
  title,
  subtitle,
  actions,
  backHref,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  backHref?: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {backHref ? (
          <Link
            href={backHref}
            className="mb-1.5 inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-foreground"
          >
            <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden>
              <path
                fillRule="evenodd"
                d="M17 10a.75.75 0 01-.75.75H5.612l4.158 3.96a.75.75 0 11-1.04 1.08l-5.5-5.25a.75.75 0 010-1.08l5.5-5.25a.75.75 0 111.04 1.08L5.612 9.25H16.25A.75.75 0 0117 10z"
                clipRule="evenodd"
              />
            </svg>
            Back
          </Link>
        ) : null}
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function SearchBar({
  placeholder = "Search…",
  defaultValue,
  name = "q",
}: {
  placeholder?: string;
  defaultValue?: string;
  name?: string;
}) {
  return (
    <form role="search" className="relative w-full sm:max-w-xs">
      <svg
        className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
        viewBox="0 0 20 20"
        fill="currentColor"
        aria-hidden
      >
        <path
          fillRule="evenodd"
          d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
          clipRule="evenodd"
        />
      </svg>
      <input
        name={name}
        defaultValue={defaultValue}
        placeholder={placeholder}
        className={cn(
          "h-9 w-full rounded-md border border-edge-strong bg-surface pl-8 pr-3 text-sm text-foreground",
          "placeholder:text-subtle focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
        )}
      />
    </form>
  );
}

export function FilterBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-edge bg-surface px-3 py-2">
      {children}
    </div>
  );
}

export function Tabs({
  tabs,
  active,
}: {
  tabs: { key: string; label: string; href: string; count?: number }[];
  active: string;
}) {
  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-edge">
      {tabs.map((t) => {
        const isActive = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            className={cn(
              "relative -mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium",
              isActive
                ? "border-accent text-foreground"
                : "border-transparent text-muted hover:border-edge-strong hover:text-foreground"
            )}
          >
            {t.label}
            {typeof t.count === "number" ? (
              <span className="ml-1.5 text-xs text-subtle">{t.count}</span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
