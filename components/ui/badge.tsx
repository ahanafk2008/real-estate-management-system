import { cn, titleCase } from "@/utils/format";
import type { StatusTone } from "./status-pill";

const TONE_CLASSES: Record<StatusTone, string> = {
  active: "bg-accent-wash text-accent",
  available: "bg-accent-wash text-accent",
  booked: "bg-gold-wash text-gold",
  sold: "bg-sold-wash text-sold",
  completed: "bg-sold-wash text-sold",
  cancelled: "bg-rose-wash text-rose",
  due: "bg-accent-wash text-accent",
  pending: "bg-gold-wash text-gold",
  draft: "bg-surface-muted text-muted",
  info: "bg-info-soft text-info",
  neutral: "bg-surface-muted text-muted",
};

function toneOf(status: string): StatusTone {
  const s = status.toUpperCase();
  switch (s) {
    case "ACTIVE":
    case "AVAILABLE":
    case "DUE":
      return "active";
    case "BOOKED":
    case "PENDING":
    case "UNPAID":
      return "booked";
    case "SOLD":
      return "sold";
    case "COMPLETED":
    case "PAID":
      return "completed";
    case "CANCELLED":
    case "BOUNCED":
      return "cancelled";
    case "DRAFT":
      return "draft";
    default:
      return "neutral";
  }
}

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
        "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ring-edge",
        TONE_CLASSES[toneOf(status)],
        className
      )}
    >
      {label ?? titleCase(status)}
    </span>
  );
}
