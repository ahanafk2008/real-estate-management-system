export const LOCALES = ["en", "bn"] as const;

export type Locale = (typeof LOCALES)[number];

export const defaultLocale: Locale = "en";

export const LOCALE_COOKIE = "rems_locale";

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  bn: "বাংলা",
};

export function isLocale(value: string | null | undefined): value is Locale {
  return value === "en" || value === "bn";
}
