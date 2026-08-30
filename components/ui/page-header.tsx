"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/utils/format";
import { Icon } from "@/components/layout/icons";

export function PageHeader({
  title,
  subtitle,
  actions,
  backHref,
  eyebrow,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  backHref?: string;
  eyebrow?: React.ReactNode;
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
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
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

export function GlobalSearch({
  placeholder = "Search…",
  shortcut = true,
  className,
}: {
  placeholder?: string;
  shortcut?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!shortcut) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/") return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || t?.isContentEditable) return;
      e.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const q = String(fd.get("q") ?? "").trim();
    const target = q ? `/customers?q=${encodeURIComponent(q)}` : "/customers";
    router.push(target);
  }

  return (
    <form
      role="search"
      onSubmit={handleSubmit}
      className={cn("relative w-full", className)}
    >
      <Icon
        name="search"
        className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
      />
      <input
        ref={inputRef}
        name="q"
        placeholder={placeholder}
        className={cn(
          "h-9 w-full rounded-[7px] border border-edge bg-surface pl-8 text-[13px] text-foreground",
          shortcut ? "pr-10" : "pr-3",
          "placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
        )}
      />
      {shortcut ? (
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-edge bg-surface-muted px-1.5 font-mono text-[10px] text-muted">
          /
        </span>
      ) : null}
    </form>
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
}: {
  tabs: { key: string; label: string; href: string; count?: number }[];
  active: string;
}) {
  const pathname = usePathname();
  return (
    <div className="flex items-center gap-0 overflow-x-auto border-b border-edge-soft">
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
