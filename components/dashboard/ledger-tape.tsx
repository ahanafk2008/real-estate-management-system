import { Money } from "@/components/ui/money";
import { cn } from "@/utils/format";

export interface LedgerTapeItem {
  label: string;
  value: number;
  tone?: "default" | "muted" | "positive" | "warning" | "danger" | "brick";
}

export function LedgerTape({
  items,
  className,
}: {
  items: LedgerTapeItem[];
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex w-full snap-x snap-mandatory items-stretch gap-px overflow-x-auto rounded-[10px] border border-edge-soft bg-edge-soft",
        className
      )}
    >
      {items.map((item) => (
        <div
          key={item.label}
          className="flex min-w-[150px] flex-1 snap-start flex-col gap-1 bg-surface px-4 py-3 sm:min-w-[170px]"
        >
          <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">
            {item.label}
          </p>
          <Money
            value={item.value}
            tone={item.tone ?? "default"}
            className="text-[15px] font-medium"
          />
        </div>
      ))}
    </div>
  );
}
