"use client";

import { useTransition } from "react";
import { setLocale } from "@/lib/i18n/actions";
import { LOCALES, LOCALE_LABELS, type Locale } from "@/lib/i18n/config";
import { useLocaleInfo } from "./locale-provider";
import { cn } from "@/utils/format";

/**
 * Visible English / বাংলা selector. Switching the interface language must
 * never alter stored records — this only sets the locale cookie and refreshes
 * the current layout.
 */
export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { locale, messages } = useLocaleInfo();
  const [pending, startTransition] = useTransition();

  function pick(next: Locale) {
    if (next === locale || pending) return;
    startTransition(async () => {
      await setLocale(next);
    });
  }

  if (compact) {
    const next: Locale = locale === "en" ? "bn" : "en";
    return (
      <button
        type="button"
        onClick={() => pick(next)}
        disabled={pending}
        aria-label={`${messages.shell.switchLanguage}: ${LOCALE_LABELS[locale]} → ${LOCALE_LABELS[next]}`}
        title={`${messages.shell.switchLanguage}: ${LOCALE_LABELS[next]}`}
        className="inline-flex h-9 min-w-9 items-center justify-center gap-1 rounded-[4px] border border-edge bg-transparent px-1.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:opacity-60"
      >
        {LOCALE_LABELS[next]}
      </button>
    );
  }

  return (
    <div
      className="flex gap-1 rounded-[7px] border border-edge p-0.5"
      role="group"
      aria-label={messages.shell.switchLanguage}
    >
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => pick(l)}
          disabled={pending}
          aria-pressed={locale === l}
          className={cn(
            "inline-flex items-center rounded px-2.5 py-1 text-[12.5px] font-medium transition-colors disabled:opacity-60",
            locale === l
              ? "bg-accent-wash text-foreground"
              : "text-muted hover:bg-surface-muted hover:text-foreground"
          )}
        >
          {LOCALE_LABELS[l]}
        </button>
      ))}
    </div>
  );
}
