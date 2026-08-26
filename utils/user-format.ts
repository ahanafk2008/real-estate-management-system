"use client";

import { useMemo } from "react";
import { useAccountPreferences } from "@/components/account/account-preferences-provider";
import type { DateFormat } from "@/utils/account-preferences";

/**
 * Timezone resolution: the user picks "system" (browser timezone) or an IANA
 * id. We never mutate the timestamp itself; we let Intl.DateTimeFormat apply
 * the offset at render time.
 */
function resolveTimezone(value: string): string | undefined {
  if (!value || value === "system") return undefined;
  return value;
}

function browserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

function formatWithIntl(
  date: Date,
  options: Intl.DateTimeFormatOptions,
  timezone: string | undefined,
): string {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: timezone }).format(date);
}

function extractParts(
  date: Date,
  options: Intl.DateTimeFormatOptions,
  timezone: string | undefined,
): Record<string, string> {
  const fmt = new Intl.DateTimeFormat("en-US", { ...options, timeZone: timezone });
  const map: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  return map;
}

/**
 * Render a date-only timestamp (no time component) in the user's chosen
 * timezone and date format. Intl.DateTimeFormat uses the locale's natural
 * ordering, so explicit formats (ISO, EU, US) use extractParts + reorder to
 * enforce the exact component order.
 */
export function formatUserDate(value: string | number | Date | null | undefined, dateFormat: DateFormat, timezone: string): string {
  if (value == null || value === "") return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";

  const tz = resolveTimezone(timezone) ?? browserTimezone();

  if (dateFormat === "system") {
    return formatWithIntl(d, { day: "2-digit", month: "short", year: "numeric" }, tz);
  }

  // For explicit formats, use formatToParts to enforce the exact component
  // ordering regardless of locale.
  const p = extractParts(d, { day: "2-digit", month: "2-digit", year: "numeric" }, tz);
  if (dateFormat === "YYYY-MM-DD") return `${p.year}-${p.month}-${p.day}`;
  if (dateFormat === "DD/MM/YYYY") return `${p.day}/${p.month}/${p.year}`;
  if (dateFormat === "MM/DD/YYYY") return `${p.month}/${p.day}/${p.year}`;

  return formatWithIntl(d, { day: "2-digit", month: "short", year: "numeric" }, tz);
}

/**
 * Render a date+time in the user's chosen timezone and date format. The time
 * portion is always shown in 24-hour form with the timezone abbreviation, so
 * the user is never misled by an ambiguous wall-clock value.
 */
export function formatUserDateTime(
  value: string | number | Date | null | undefined,
  dateFormat: DateFormat,
  timezone: string,
): string {
  if (value == null || value === "") return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";

  const tz = resolveTimezone(timezone) ?? browserTimezone();

  const datePart = formatUserDate(d, dateFormat, timezone);
  const timePart = formatWithIntl(d, { hour: "2-digit", minute: "2-digit", hour12: false }, tz);
  const tzAbbr = formatWithIntl(d, { timeZoneName: "short" }, tz).replace(/^.*?([A-Z][A-Za-z+0-9_-]+)$/, "$1");
  return `${datePart} · ${timePart} ${tzAbbr}`;
}

/**
 * Hook variant: read the current preferences and format a value in one call.
 */
export function useUserDateFormatter() {
  const { preferences } = useAccountPreferences();
  return useMemo(
    () => ({
      formatDate: (value: string | number | Date | null | undefined) =>
        formatUserDate(value, preferences.dateFormat, preferences.timezone),
      formatDateTime: (value: string | number | Date | null | undefined) =>
        formatUserDateTime(value, preferences.dateFormat, preferences.timezone),
      timezone: preferences.timezone,
      dateFormat: preferences.dateFormat,
    }),
    [preferences.dateFormat, preferences.timezone],
  );
}
