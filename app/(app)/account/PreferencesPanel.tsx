"use client";

import { useState } from "react";

const THEMES = ["system", "light", "dark"] as const;
type Theme = (typeof THEMES)[number];

const TIMEZONES = [
  "auto",
  "Asia/Dhaka",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Los_Angeles",
  "UTC",
] as const;

const DATE_FORMATS = [
  { value: "system", label: "System default" },
  { value: "YYYY-MM-DD", label: "2026-08-26 (ISO)" },
  { value: "DD/MM/YYYY", label: "26/08/2026 (EU)" },
  { value: "MM/DD/YYYY", label: "08/26/2026 (US)" },
] as const;

type DateFormat = (typeof DATE_FORMATS)[number]["value"];

function readInitial(fallback: string, key: string): string {
  if (typeof window === "undefined") return fallback;
  return window.localStorage.getItem(key) ?? fallback;
}

function initialTheme(): Theme {
  return readInitial("system", "account.theme") as Theme;
}
function initialTimezone(): string {
  return readInitial("auto", "account.timezone");
}
function initialDateFormat(): DateFormat {
  return readInitial("system", "account.dateFormat") as DateFormat;
}

export function PreferencesPanel() {
  // Initial values are read during the first render on the client. Because
  // localStorage is not available on the server, the server renders the
  // fallback; the client picks up the stored value on hydration.
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [timezone, setTimezone] = useState<string>(initialTimezone);
  const [dateFormat, setDateFormat] = useState<DateFormat>(initialDateFormat);
  const [saved, setSaved] = useState<string | null>(null);

  function applyTheme(next: Theme) {
    setTheme(next);
    const root = document.documentElement;
    if (next === "dark") root.classList.add("dark");
    else if (next === "light") root.classList.remove("dark");
    else root.classList.remove("dark");
    if (typeof window !== "undefined") window.localStorage.setItem("account.theme", next);
    setSaved("Theme updated.");
  }

  function applyTimezone(next: string) {
    setTimezone(next);
    if (typeof window !== "undefined") window.localStorage.setItem("account.timezone", next);
    setSaved("Timezone preference saved.");
  }

  function applyDateFormat(next: DateFormat) {
    setDateFormat(next);
    if (typeof window !== "undefined") window.localStorage.setItem("account.dateFormat", next);
    setSaved("Date format preference saved.");
  }

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="pref-theme" className="block text-xs font-medium text-muted">
          Theme
        </label>
        <select
          id="pref-theme"
          value={theme}
          onChange={(e) => applyTheme(e.target.value as Theme)}
          className="mt-1 w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm text-foreground focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
        >
          {THEMES.map((t) => (
            <option key={t} value={t}>
              {t === "system" ? "System default" : t === "dark" ? "Dark" : "Light"}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="pref-tz" className="block text-xs font-medium text-muted">
          Timezone
        </label>
        <select
          id="pref-tz"
          value={timezone}
          onChange={(e) => applyTimezone(e.target.value)}
          className="mt-1 w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm text-foreground focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
        >
          {TIMEZONES.map((tz) => (
            <option key={tz} value={tz}>
              {tz === "auto" ? "Use browser timezone" : tz}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="pref-date" className="block text-xs font-medium text-muted">
          Date format
        </label>
        <select
          id="pref-date"
          value={dateFormat}
          onChange={(e) => applyDateFormat(e.target.value as DateFormat)}
          className="mt-1 w-full rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm text-foreground focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
        >
          {DATE_FORMATS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </div>

      {saved ? <p className="text-xs text-success" role="status">{saved}</p> : null}
      <p className="text-[11px] text-muted">Preferences are stored on this device only.</p>
    </div>
  );
}
