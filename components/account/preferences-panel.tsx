"use client";

import { useTransition } from "react";
import { useTheme } from "@/components/theme/theme-provider";
import { useAccountPreferences } from "./account-preferences-provider";
import {
  DATE_FORMATS,
  TIMEZONES,
  type DateFormat,
} from "@/utils/account-preferences";
import type { ThemePreference } from "@/utils/theme";
import { cn } from "@/utils/format";

const THEME_OPTIONS: { value: ThemePreference; label: string; description: string }[] = [
  { value: "system", label: "System", description: "Follow OS preference" },
  { value: "light", label: "Light", description: "Light application theme" },
  { value: "dark", label: "Dark", description: "Dark application theme" },
];

interface RowProps {
  id: string;
  title: string;
  description: string;
  children: React.ReactNode;
}

function SettingsRow({ id, title, description, children }: RowProps) {
  return (
    <div className="grid grid-cols-1 gap-3 border-t border-edge py-4 first:border-t-0 first:pt-0 sm:grid-cols-[minmax(0,1fr)_minmax(220px,280px)] sm:items-center sm:gap-6">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {title}
        </label>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
      </div>
      <div className="sm:justify-self-end">{children}</div>
    </div>
  );
}

function Select({
  id,
  value,
  onChange,
  options,
  ariaLabel,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string; hint?: string }>;
  ariaLabel: string;
}) {
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full min-w-0 rounded-md border border-edge-strong bg-surface px-2.5 py-1.5 text-sm text-foreground focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.hint ? `${opt.label} — ${opt.hint}` : opt.label}
        </option>
      ))}
    </select>
  );
}

function SegmentedTheme({ value, onChange }: { value: ThemePreference; onChange: (v: ThemePreference) => void }) {
  return (
    <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-md border border-edge-strong p-0.5">
      {THEME_OPTIONS.map((opt) => {
        const selected = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.value)}
            className={cn(
              "rounded px-3 py-1 text-xs font-medium transition-colors",
              selected ? "bg-accent text-accent-foreground" : "text-muted hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function PreferencesPanel() {
  const { preferences, setPreference } = useAccountPreferences();
  // Touch the theme provider so it re-applies on cross-tab changes too.
  const { setPreference: setThemePreference } = useTheme();
  const [, startTransition] = useTransition();

  function handleTheme(next: ThemePreference) {
    startTransition(() => {
      setPreference("theme", next);
      setThemePreference(next);
    });
  }

  function handleTimezone(next: string) {
    startTransition(() => setPreference("timezone", next));
  }

  function handleDateFormat(next: DateFormat) {
    startTransition(() => setPreference("dateFormat", next));
  }

  const timezoneOptions = TIMEZONES.map((t) => ({ value: t.value, label: t.label }));
  const dateFormatOptions = DATE_FORMATS.map((f) => ({ value: f.value, label: f.label, hint: f.hint }));

  return (
    <div role="group" aria-label="Preferences" className="divide-y divide-edge">
      <SettingsRow
        id="pref-theme"
        title="Theme"
        description="Light, dark, or follow your operating system."
      >
        <SegmentedTheme value={preferences.theme} onChange={handleTheme} />
      </SettingsRow>

      <SettingsRow
        id="pref-timezone"
        title="Timezone"
        description="Used for every date and time in this application."
      >
        <Select
          id="pref-timezone"
          value={preferences.timezone}
          onChange={handleTimezone}
          options={timezoneOptions}
          ariaLabel="Timezone"
        />
      </SettingsRow>

      <SettingsRow
        id="pref-date"
        title="Date format"
        description="Choose how dates appear in lists, records, and receipts."
      >
        <Select
          id="pref-date"
          value={preferences.dateFormat}
          onChange={(v) => handleDateFormat(v as DateFormat)}
          options={dateFormatOptions}
          ariaLabel="Date format"
        />
      </SettingsRow>
    </div>
  );
}
