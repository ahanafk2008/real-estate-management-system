export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * Mask an email for display, e.g. "r••••••@gmail.com". Used after a password
 * verification email is sent so the address is recognizable without being
 * fully revealed.
 */
export function maskEmail(email: string | null | undefined): string {
  if (!email || !email.includes("@")) return "your email";
  const [local, domain] = email.split("@");
  if (!local || !domain) return "your email";
  const hidden = Math.max(Math.min(local.length - 1, 8), 1);
  return `${local[0]}${"•".repeat(hidden)}@${domain}`;
}

const taka = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

/** Shown when a monetary value is genuinely unknown (e.g. a legacy price). */
export const PRICE_NOT_STATED = "Price not stated";

export function formatTaka(
  amount: number | null | undefined,
  placeholder: string = PRICE_NOT_STATED
): string {
  if (amount == null || Number.isNaN(amount)) return placeholder;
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

export function toInputDate(value: string | null | undefined): string {
  if (!value) return "";
  return value.slice(0, 10);
}

/**
 * Day-group heading for the Activity feed: "Today" / "Yesterday" for the
 * recent days, otherwise the shared date format ("17 Sep 2026"). Computed
 * against calendar days in the server's timezone.
 */
export function formatDayGroup(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  const now = new Date();
  if (Number.isNaN(d.getTime())) return "—";
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayDiff = Math.round((startOf(d) - startOf(now)) / 86_400_000);
  if (dayDiff === 0) return "Today";
  if (dayDiff === -1) return "Yesterday";
  if (dayDiff === 1) return "Tomorrow";
  return formatDate(value);
}

/**
 * Time-of-day only ("11:42 PM") for timeline rows.
 */
export function formatTimeOfDay(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: true }).format(d);
}
