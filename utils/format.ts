export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

const taka = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

export function formatTaka(amount: number | null | undefined): string {
  if (amount == null || Number.isNaN(amount)) return "৳0";
  return `৳${taka.format(amount)}`;
}

const dateFmt = new Intl.DateTimeFormat("en-BD", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const dateTimeFmt = new Intl.DateTimeFormat("en-BD", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(d.getTime())) return "—";
  return dateFmt.format(d);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return dateTimeFmt.format(d);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function truncate(value: string, max = 60): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

type Tone = "green" | "red" | "amber" | "gray" | "blue";

export const STATUS_TONE: Record<string, Tone> = {
  ACTIVE: "green",
  PAID: "green",
  COMPLETED: "green",
  SOLD: "green",
  CANCELLED: "red",
  BOUNCED: "red",
  REVERSED: "gray",
  ARCHIVED: "gray",
  INACTIVE: "gray",
  BOOKED: "amber",
  UNPAID: "amber",
  AVAILABLE: "blue",
  PENDING: "amber",
  DRAFT: "gray",
};

export type { Tone };

export function toneOf(status: string): Tone {
  return STATUS_TONE[status] ?? "gray";
}

export const TONE_CLASSES: Record<Tone, string> = {
  green: "bg-success-soft text-success ring-success/20",
  red: "bg-danger-soft text-danger ring-danger/20",
  amber: "bg-warning-soft text-warning ring-warning/20",
  gray: "bg-surface-muted text-muted ring-muted/20",
  blue: "bg-info-soft text-info ring-info/20",
};

export function toInputDate(value: string | null | undefined): string {
  if (!value) return "";
  return value.slice(0, 10);
}
