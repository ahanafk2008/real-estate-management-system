import { cn } from "@/utils/format";

export function Stat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "positive" | "warning" | "danger" | "info";
}) {
  const tones = {
    default: "text-foreground",
    positive: "text-accent",
    warning: "text-gold",
    danger: "text-brick",
    info: "text-info",
  } as const;
  return (
    <div className="rounded-[10px] border border-edge-soft bg-surface p-4">
      <p className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
        {label}
      </p>
      <p
        className={cn(
          "mt-1.5 font-mono text-[20px] font-medium tabular-nums sm:text-[22px]",
          tones[tone]
        )}
      >
        {value}
      </p>
    </div>
  );
}
