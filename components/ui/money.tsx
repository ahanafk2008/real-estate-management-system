import { cn, formatTaka } from "@/utils/format";

export function Money({
  value,
  className,
  suffix,
  currency = true,
  tone = "default",
  placeholder,
}: {
  value: number | null | undefined;
  className?: string;
  suffix?: string;
  currency?: boolean;
  tone?: "default" | "muted" | "positive" | "warning" | "danger" | "brick";
  /** Text for a genuinely unknown amount; defaults to "Price not stated". */
  placeholder?: string;
}) {
  const toneCls =
    tone === "muted"
      ? "text-muted"
      : tone === "positive"
        ? "text-accent"
        : tone === "warning"
          ? "text-gold"
          : tone === "danger" || tone === "brick"
            ? "text-brick"
            : "text-foreground";
  return (
    <span
      className={cn(
        "whitespace-nowrap font-mono tabular-nums",
        toneCls,
        className
      )}
    >
      {currency ? formatTaka(value, placeholder) : value == null ? "—" : String(value)}
      {suffix ? <span className="ml-0.5 text-subtle">{suffix}</span> : null}
    </span>
  );
}

export function FinancialSummary({
  payable,
  paid,
  remaining,
  remainingLabel = "Remaining",
  compact,
}: {
  payable: number;
  paid: number;
  remaining: number;
  /** Label for the outstanding-balance column; callers may rename it (e.g. "Total Outstanding Balance"). */
  remainingLabel?: string;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @sm:grid-cols-3">
          <KvRow label="Total payable" value={<Money value={payable} />} />
          <KvRow label="Total paid" value={<Money value={paid} tone="positive" />} />
          <KvRow
            label={remainingLabel}
            value={
              <Money value={remaining} tone={remaining > 0 ? "brick" : "positive"} />
            }
          />
        </div>
      </div>
    );
  }
  return (
    // Container query, not a viewport breakpoint: the summary only gets three
    // columns when its own container has room. Inside a narrow desktop column
    // (settlement detail at lg) the rows stack; previously the label box
    // collapsed to 0px and the amount painted on top of the label.
    <div className="@container">
      <div className="grid grid-cols-1 gap-3 @sm:grid-cols-3">
        <KvRow label="Total payable" value={<Money value={payable} />} />
        <KvRow label="Total paid" value={<Money value={paid} tone="positive" />} />
        <KvRow
          label={remainingLabel}
          value={
            <Money value={remaining} tone={remaining > 0 ? "brick" : "positive"} />
          }
        />
      </div>
    </div>
  );
}

export function KvRow({
  label,
  value,
  hint,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-edge-soft py-2.5 last:border-b-0">
      <div className="min-w-0">
        <p className="font-mono text-[10.5px] uppercase tracking-[1.3px] text-subtle">
          {label}
        </p>
        {hint ? <p className="mt-0.5 text-[12px] text-muted">{hint}</p> : null}
      </div>
      <div className="shrink-0 text-right text-[14px] font-medium">{value}</div>
    </div>
  );
}
