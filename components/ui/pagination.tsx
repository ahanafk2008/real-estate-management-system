"use client";

import Link from "next/link";
import { cn } from "@/utils/format";

export function Pagination({
  page,
  pageSize,
  total,
  basePath,
}: {
  page: number;
  pageSize: number;
  total: number;
  basePath: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;

  const pageNumbers: (number | "…")[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 1) {
      pageNumbers.push(p);
    } else if (pageNumbers[pageNumbers.length - 1] !== "…") {
      pageNumbers.push("…");
    }
  }

  const href = (p: number) => {
    const separator = basePath.includes("?") ? "&" : "?";
    return `${basePath}${separator}page=${p}`;
  };

  return (
    <nav className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-edge px-4 py-2.5">
      <p className="text-xs text-muted">
        {total} result{total === 1 ? "" : "s"} · page {page} of {pages}
      </p>
      <div className="flex flex-wrap items-center gap-1">
        {page > 1 ? (
          <Link
            href={href(page - 1)}
            className="rounded-md border border-edge px-2.5 py-1 text-xs font-medium text-muted hover:bg-surface-muted"
          >
            Previous
          </Link>
        ) : null}
        {pageNumbers.map((p, i) =>
          p === "…" ? (
            <span key={`gap-${i}`} className="px-1 text-xs text-subtle">
              …
            </span>
          ) : (
            <Link
              key={p}
              href={href(p)}
              aria-current={p === page ? "page" : undefined}
              className={cn(
                "min-w-7 rounded-md border px-2 py-1 text-center text-xs font-medium",
                p === page
                  ? "border-accent bg-accent text-accent-foreground"
                  : "border-edge text-muted hover:bg-surface-muted"
              )}
            >
              {p}
            </Link>
          )
        )}
        {page < pages ? (
          <Link
            href={href(page + 1)}
            className="rounded-md border border-edge px-2.5 py-1 text-xs font-medium text-muted hover:bg-surface-muted"
          >
            Next
          </Link>
        ) : null}
      </div>
    </nav>
  );
}
