import { cache } from "react";
import { cookies } from "next/headers";
import { catalogs, type Messages } from "./catalog";
import { defaultLocale, isLocale, LOCALE_COOKIE, type Locale } from "./config";

/** Read the UI locale for the current request. Defaults to English. */
export const getLocale = cache(async (): Promise<Locale> => {
  const store = await cookies();
  const value = store.get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : defaultLocale;
});

/** Locale + catalog for server components. Never touches stored business data. */
export const getMessages = cache(async (): Promise<{ locale: Locale; messages: Messages }> => {
  const locale = await getLocale();
  return { locale, messages: catalogs[locale] };
});
