import { formatTaka } from "@/utils/format";
import { cn } from "@/utils/format";

export function Money({
  value,
  className,
  suffix,
  currency = true,
}: {
  value: number | null | undefined;
  className?: string;
  suffix?: string;
  currency?: boolean;
}) {
  return (
    <span className={cn("whitespace-nowrap tabular-nums", className)}>
      {currency ? formatTaka(value) : value == null ? "—" : String(value)}
      {suffix ? <span className="text-subtle"> {suffix}</span> : null}
    </span>
  );
}

export function FinancialSummary({
  payable,
  paid,
  remaining,
  compact,
}: {
  payable: number;
  paid: number;
  remaining: number;
  compact?: boolean;
}) {
  const cell = compact
    ? "flex flex-col gap-0.5"
    : "rounded-lg border border-edge bg-surface p-3";
  const label = "text-xs font-medium uppercase tracking-wide text-muted";
  const value = "text-lg font-semibold tabular-nums text-foreground";
  return (
    <div className={compact ? "grid gap-3 sm:grid-cols-3 sm:gap-4" : "grid gap-3 sm:grid-cols-3"}>
      <div className={cell}>
        <span className={label}>Total payable</span>
        <span className={value}>
          <Money value={payable} />
        </span>
      </div>
      <div className={cell}>
        <span className={label}>Total paid</span>
        <span className={cn(value, "text-success")}>
          <Money value={paid} />
        </span>
      </div>
      <div className={cell}>
        <span className={label}>Remaining</span>
        <span className={cn(value, remaining > 0 ? "text-warning" : "text-success")}>
          <Money value={remaining} />
        </span>
      </div>
    </div>
  );
}
