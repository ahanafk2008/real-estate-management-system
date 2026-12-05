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
        "grid w-full grid-cols-1 gap-px overflow-hidden rounded-[10px] border border-edge-soft bg-edge-soft min-[375px]:grid-cols-2 sm:flex sm:snap-x sm:snap-mandatory sm:overflow-x-auto",
        className
      )}
    >
      {items.map((item) => (
        <div
          key={item.label}
          className="flex min-w-0 flex-col gap-1 bg-surface px-4 py-3 sm:min-w-[170px] sm:flex-1 sm:snap-start"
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
