import { cn } from "@/utils/format";

export function AttentionDot({
  tone = "brick",
  className,
}: {
  tone?: "brick" | "gold";
  className?: string;
}) {
  const wash = tone === "brick" ? "bg-brick-wash" : "bg-gold-wash";
  const dot = tone === "brick" ? "bg-brick" : "bg-gold";
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex h-3 w-3 shrink-0 items-center justify-center",
        className
      )}
    >
      <span className={cn("absolute inset-0 rounded-full", wash)} />
      <span className={cn("relative h-2 w-2 rounded-full", dot)} />
    </span>
  );
}
