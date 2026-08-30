/**
 * Account preferences: timezone, date format, and (transparently) the theme.
 *
 * The theme is owned by the existing ThemeProvider (utils/theme.ts) so that
 * the header switcher, the inlined boot script, and the account page all
 * share one source of truth. The other two preferences (timezone, date
 * format) are presentation-only and are not part of the theme.
 *
 * One namespaced localStorage key holds all three values so the data is
 * trivial to inspect, reset, and version.
 */

import type { ThemePreference } from "@/utils/theme";
import { readStoredTheme, THEME_STORAGE_KEY } from "@/utils/theme";

export const ACCOUNT_PREFERENCES_STORAGE_KEY = "rems:account-preferences";

export type DateFormat = "system" | "YYYY-MM-DD" | "DD/MM/YYYY" | "MM/DD/YYYY";

export const DATE_FORMATS: ReadonlyArray<{ value: DateFormat; label: string; hint: string }> = [
  { value: "system", label: "System default", hint: "Use the browser locale." },
  { value: "YYYY-MM-DD", label: "ISO", hint: "2026-08-26" },
  { value: "DD/MM/YYYY", label: "European", hint: "26/08/2026" },
  { value: "MM/DD/YYYY", label: "American", hint: "08/26/2026" },
] as const;

export const TIMEZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "system", label: "System default" },
  { value: "Asia/Dhaka", label: "Asia/Dhaka (UTC+06:00)" },
  { value: "Asia/Kolkata", label: "Asia/Kolkata (UTC+05:30)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (UTC+08:00)" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo (UTC+09:00)" },
  { value: "Europe/London", label: "Europe/London" },
  { value: "Europe/Berlin", label: "Europe/Berlin" },
  { value: "America/New_York", label: "America/New_York" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles" },
  { value: "UTC", label: "UTC" },
] as const;

export interface AccountPreferences {
  /** Mirrors ThemePreference so the existing theme system stays in sync. */
  theme: ThemePreference;
  /** IANA timezone identifier, or "system" to use the browser timezone. */
  timezone: string;
  /** Display format for dates; see DATE_FORMATS. */
  dateFormat: DateFormat;
}

export const DEFAULT_PREFERENCES: AccountPreferences = {
  theme: "system",
  timezone: "system",
  dateFormat: "system",
};

function isTheme(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function isDateFormat(value: unknown): value is DateFormat {
  return value === "system" || value === "YYYY-MM-DD" || value === "DD/MM/YYYY" || value === "MM/DD/YYYY";
}

function isTimezone(value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (value === "system") return true;
  // Defer to Intl to validate IANA identifiers.
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function readAccountPreferences(): AccountPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(ACCOUNT_PREFERENCES_STORAGE_KEY);
    let parsed: Partial<AccountPreferences> = {};
    if (raw) {
      parsed = JSON.parse(raw) as Partial<AccountPreferences>;
    }
    // The shared `theme` key is the single source of truth for the theme. It is
    // written by ThemeProvider.setPreference — i.e. by the header switcher, the
    // /settings page, AND the account panel — so it always holds the user's most
    // recent explicit choice. It must win over any theme value stored inside the
    // account-preferences blob (which is only written when the theme is changed
    // on the account page); otherwise a stale copy here would flip the theme
    // every time AccountPreferencesProvider mounts (i.e. on every visit to
    // Account Settings). The stored account-prefs theme is only a legacy
    // fallback for when the shared key has never been written.
    const themeFromShared = readStoredTheme();
    const theme = themeFromShared ?? (isTheme(parsed.theme) ? parsed.theme : DEFAULT_PREFERENCES.theme);
    return {
      theme,
      timezone: isTimezone(parsed.timezone) ? (parsed.timezone as string) : DEFAULT_PREFERENCES.timezone,
      dateFormat: isDateFormat(parsed.dateFormat) ? parsed.dateFormat : DEFAULT_PREFERENCES.dateFormat,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function writeAccountPreferences(next: AccountPreferences): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ACCOUNT_PREFERENCES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable; the in-memory state still updates for this session.
  }
}

export type AccountPreferenceKey = keyof AccountPreferences;

export function updateAccountPreference<K extends AccountPreferenceKey>(
  current: AccountPreferences,
  key: K,
  value: AccountPreferences[K],
): AccountPreferences {
  return { ...current, [key]: value };
}
