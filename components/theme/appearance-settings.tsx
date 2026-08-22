"use client";

import { useTheme } from "./theme-provider";
import type { ThemePreference } from "@/utils/theme";
import { cn } from "@/utils/format";

const OPTIONS: { value: ThemePreference; label: string; description: string }[] = [
  { value: "light", label: "Light", description: "Always use the light theme." },
  { value: "dark", label: "Dark", description: "Always use the dark theme." },
  { value: "system", label: "System", description: "Follow the operating system setting." },
];

function LightIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-5 w-5" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
    </svg>
  );
}

function DarkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-5 w-5" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" />
    </svg>
  );
}

function SystemIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-5 w-5" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25" />
    </svg>
  );
}

const ICONS: Record<ThemePreference, React.ReactNode> = {
  light: <LightIcon />,
  dark: <DarkIcon />,
  system: <SystemIcon />,
};

export function AppearanceSettings() {
  const { preference, setPreference } = useTheme();
  return (
    <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Appearance">
      {OPTIONS.map((opt) => {
        const selected = preference === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => setPreference(opt.value)}
            className={cn(
              "flex flex-col items-start gap-2.5 rounded-lg border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
              selected
                ? "border-accent bg-surface-muted ring-1 ring-inset ring-accent"
                : "border-edge-strong bg-surface hover:border-muted hover:bg-surface-muted"
            )}
          >
            <span
              className={cn(
                "flex h-9 w-9 items-center justify-center rounded-md border",
                selected ? "border-accent bg-accent text-accent-foreground" : "border-edge-strong bg-surface text-muted"
              )}
            >
              {ICONS[opt.value]}
            </span>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="text-sm font-medium text-foreground">{opt.label}</span>
              <span
                className={cn(
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2",
                  selected ? "border-accent bg-accent" : "border-edge-strong"
                )}
                aria-hidden
              >
                {selected ? (
                  <svg viewBox="0 0 20 20" fill="currentColor" className="h-2.5 w-2.5 text-accent-foreground" aria-hidden>
                    <path
                      fillRule="evenodd"
                      d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                      clipRule="evenodd"
                    />
                  </svg>
                ) : null}
              </span>
            </span>
            <span className="text-xs text-muted">{opt.description}</span>
          </button>
        );
      })}
    </div>
  );
}