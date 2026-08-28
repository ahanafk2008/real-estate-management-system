"use client";

import { useTheme } from "./theme-provider";
import { THEME_PREFERENCES, type ThemePreference } from "@/utils/theme";
import { cn } from "@/utils/format";

const LABELS: Record<ThemePreference, string> = {
  light: "Light",
  dark: "Dark",
  system: "System",
};

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" />
    </svg>
  );
}

function SystemIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25" />
    </svg>
  );
}

const ICONS: Record<ThemePreference, React.ReactNode> = {
  light: <SunIcon />,
  dark: <MoonIcon />,
  system: <SystemIcon />,
};

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { preference, setPreference } = useTheme();

  if (compact) {
    return (
      <button
        type="button"
        onClick={() => {
          const next: ThemePreference =
            preference === "light" ? "dark" : preference === "dark" ? "system" : "light";
          setPreference(next);
        }}
        aria-label={`Theme: ${LABELS[preference]}. Click to switch.`}
        title={`Theme: ${LABELS[preference]}`}
        className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] border border-edge bg-transparent text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
      >
        {ICONS[preference]}
      </button>
    );
  }

  return (
    <div className="flex gap-1 rounded-[7px] border border-edge p-0.5" role="group" aria-label="Theme">
      {THEME_PREFERENCES.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => setPreference(p)}
          aria-pressed={preference === p}
          className={cn(
            "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[12.5px] font-medium transition-colors",
            preference === p
              ? "bg-accent-wash text-foreground"
              : "text-muted hover:bg-surface-muted hover:text-foreground"
          )}
        >
          {ICONS[p]}
          {LABELS[p]}
        </button>
      ))}
    </div>
  );
}
