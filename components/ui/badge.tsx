import { cn, TONE_CLASSES, toneOf, titleCase } from "@/utils/format";

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string;
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        TONE_CLASSES[toneOf(status)],
        className
      )}
    >
      {label ?? titleCase(status)}
    </span>
  );
}
