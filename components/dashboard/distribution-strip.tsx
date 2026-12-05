import { cn } from "@/utils/format";
import { fmt } from "@/lib/i18n/catalog";

export interface DistributionItem {
  label: string;
  value: number;
  tone: "available" | "booked" | "sold";
}

export function DistributionStrip({
  items,
  total,
  heading = "Inventory composition",
  totalLabel,
  className,
}: {
  items: DistributionItem[];
  total: number;
  /** Localized strip heading. */
  heading?: string;
  /** Localized "{count} plots total" template. */
  totalLabel?: string;
  className?: string;
}) {
  const safeTotal = total > 0 ? total : 1;
  const toneClass: Record<DistributionItem["tone"], string> = {
    available: "bg-accent",
    booked: "bg-gold",
    sold: "bg-sold",
  };
  return (
    <div
      className={cn(
        "rounded-[10px] border border-edge-soft bg-surface p-4 sm:p-5",
        className
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-mono text-[10px] uppercase tracking-[1.3px] text-subtle">
          {heading}
        </p>
        <p className="font-mono text-[10.5px] text-subtle">
          {fmt(totalLabel ?? "{count} plots total", { count: total })}
        </p>
      </div>
      <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-surface-muted">
        {items.map((it) => {
          const pct = (it.value / safeTotal) * 100;
          if (pct <= 0) return null;
          return (
            <div
              key={it.label}
              className={cn("h-full", toneClass[it.tone])}
              style={{ width: `${pct}%` }}
              aria-hidden
            />
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {items.map((it) => (
          <div key={it.label} className="flex items-center gap-2 text-[12.5px]">
            <span
              aria-hidden
              className={cn("h-[8px] w-[8px] rounded-[2px]", toneClass[it.tone])}
            />
            <span className="text-muted">{it.label}</span>
            <span className="font-mono tabular-nums text-foreground">
              {it.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
