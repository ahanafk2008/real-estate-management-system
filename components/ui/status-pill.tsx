import { cn } from "@/utils/format";

export type StatusTone =
  | "active"
  | "available"
  | "booked"
  | "sold"
  | "completed"
  | "cancelled"
  | "due"
  | "pending"
  | "draft"
  | "info"
  | "neutral";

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

const TONE_DOT: Record<StatusTone, string> = {
  active: "bg-accent",
  available: "bg-accent",
  booked: "bg-gold",
  sold: "bg-sold",
  completed: "bg-sold",
  cancelled: "bg-rose",
  due: "bg-accent",
  pending: "bg-gold",
  draft: "bg-muted",
  info: "bg-info",
  neutral: "bg-muted",
};

function mapStatus(status: string): { tone: StatusTone; label: string } {
  const s = status.toUpperCase();
  switch (s) {
    case "ACTIVE":
      return { tone: "active", label: "Active" };
    case "AVAILABLE":
      return { tone: "available", label: "Available" };
    case "BOOKED":
      return { tone: "booked", label: "Booked" };
    case "SOLD":
      return { tone: "sold", label: "Sold" };
    case "COMPLETED":
      return { tone: "completed", label: "Completed" };
    case "PAID":
      return { tone: "completed", label: "Paid" };
    case "CANCELLED":
      return { tone: "cancelled", label: "Cancelled" };
    case "DUE":
      return { tone: "due", label: "Due" };
    case "PENDING":
      return { tone: "pending", label: "Pending" };
    case "DRAFT":
      return { tone: "draft", label: "Draft" };
    case "REVERSED":
      return { tone: "neutral", label: "Reversed" };
    case "ARCHIVED":
      return { tone: "neutral", label: "Archived" };
    case "INACTIVE":
      return { tone: "neutral", label: "Inactive" };
    case "UNPAID":
      return { tone: "pending", label: "Unpaid" };
    case "BOUNCED":
      return { tone: "cancelled", label: "Bounced" };
    default:
      return {
        tone: "neutral",
        label: status
          .toLowerCase()
          .split("_")
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(" "),
      };
  }
}

export function StatusPill({
  status,
  label,
  tone,
  className,
  withDot = true,
  title,
}: {
  status?: string;
  label?: string;
  tone?: StatusTone;
  className?: string;
  withDot?: boolean;
  /** Optional tooltip / accessible explanation (e.g. derived-state reasoning). */
  title?: string;
}) {
  const computed = status ? mapStatus(status) : null;
  const finalTone = tone ?? computed?.tone ?? "neutral";
  const finalLabel = label ?? computed?.label ?? "";
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-[5px] rounded-full px-2.5 py-0.5 text-[11px] font-medium leading-5",
        TONE_CLASSES[finalTone],
        className
      )}
    >
      {withDot ? (
        <span
          className={cn("h-[5px] w-[5px] rounded-full", TONE_DOT[finalTone])}
          aria-hidden
        />
      ) : null}
      {finalLabel}
    </span>
  );
}

export function MethodTag({
  method,
  label,
  className,
}: {
  method: string;
  /** Localized display label; defaults to Title-Cased method. */
  label?: string;
  className?: string;
}) {
  const formatted =
    label ??
    method
      .toLowerCase()
      .split("_")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border border-edge px-2 py-px font-mono text-[10.5px] uppercase tracking-[0.6px] text-muted",
        className
      )}
    >
      {formatted}
    </span>
  );
}
