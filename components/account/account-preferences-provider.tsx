"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ACCOUNT_PREFERENCES_STORAGE_KEY,
  DEFAULT_PREFERENCES,
  readAccountPreferences,
  updateAccountPreference,
  writeAccountPreferences,
  type AccountPreferences,
  type AccountPreferenceKey,
} from "@/utils/account-preferences";
import { applyTheme, persistTheme, THEME_STORAGE_KEY } from "@/utils/theme";
import { notifyThemeChanged } from "@/components/theme/theme-provider";

interface AccountPreferencesContextValue {
  preferences: AccountPreferences;
  setPreference: <K extends AccountPreferenceKey>(key: K, value: AccountPreferences[K]) => void;
  resetPreferences: () => void;
}

const AccountPreferencesContext = createContext<AccountPreferencesContextValue | null>(null);

const listeners = new Set<() => void>();

// Cache the parsed snapshot keyed by both the raw account preferences
// string AND the shared theme key, since readAccountPreferences now falls
// back to the shared theme storage. React's useSyncExternalStore compares
// snapshots with Object.is, so getSnapshot must return the SAME object
// reference whenever the underlying value has not changed.
let cachedRaw: string | null | undefined = undefined;
let cachedTheme: string | null | undefined = undefined;
let cachedSnapshot: AccountPreferences | null = null;

function readRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ACCOUNT_PREFERENCES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function readThemeRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function subscribe(onStoreChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === ACCOUNT_PREFERENCES_STORAGE_KEY || e.key === THEME_STORAGE_KEY) {
      onStoreChange();
    }
  };
  window.addEventListener("storage", onStorage);
  listeners.add(onStoreChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    listeners.delete(onStoreChange);
  };
}

function getSnapshot(): AccountPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;
  const raw = readRaw();
  const themeRaw = readThemeRaw();
  if (raw === cachedRaw && themeRaw === cachedTheme && cachedSnapshot !== null) {
    return cachedSnapshot;
  }
  // The raw value changed (or this is the first read). Parse once and cache the
  // resulting object so subsequent calls with the same raw return it verbatim.
  // readAccountPreferences handles invalid JSON and bad values by falling back
  // to defaults, so the cached snapshot is always a valid AccountPreferences.
  cachedSnapshot = readAccountPreferences();
  cachedRaw = raw;
  cachedTheme = themeRaw;
  return cachedSnapshot;
}

// Stable constant for SSR: the server has no localStorage, so the first client
// render must agree with it to avoid a hydration mismatch.
const SERVER_SNAPSHOT: AccountPreferences = DEFAULT_PREFERENCES;

function getServerSnapshot(): AccountPreferences {
  return SERVER_SNAPSHOT;
}

function notify(): void {
  for (const listener of listeners) listener();
}

export function AccountPreferencesProvider({ children }: { children: ReactNode }) {
  // useSyncExternalStore reads localStorage; the server snapshot is the
  // default so SSR and the first client render agree (no hydration mismatch).
  const preferences = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // Apply theme from account preferences; the theme preference is synced
  // via the shared localStorage key (managed by ThemeProvider). We only
  // apply here; we do NOT persist back to avoid overwriting the user's
  // explicit choice made via the header switcher.
  useEffect(() => {
    applyTheme(preferences.theme);
    notifyThemeChanged();
  }, [preferences.theme]);

  const setPreference = useCallback(
    <K extends AccountPreferenceKey>(key: K, value: AccountPreferences[K]) => {
      const next = updateAccountPreference(readAccountPreferences(), key, value);
      writeAccountPreferences(next);
      if (key === "theme") {
        // Apply immediately for snappier UI; the effect above will also run
        // because preferences.theme changes. Also persist to shared storage
        // so ThemeProvider and header switcher stay in sync.
        persistTheme(value as AccountPreferences["theme"]);
        applyTheme(value as AccountPreferences["theme"]);
      }
      notify();
    },
    [],
  );

  const resetPreferences = useCallback(() => {
    writeAccountPreferences(DEFAULT_PREFERENCES);
    persistTheme(DEFAULT_PREFERENCES.theme);
    applyTheme(DEFAULT_PREFERENCES.theme);
    notify();
  }, []);

  const value = useMemo(
    () => ({ preferences, setPreference, resetPreferences }),
    [preferences, setPreference, resetPreferences],
  );

  return <AccountPreferencesContext.Provider value={value}>{children}</AccountPreferencesContext.Provider>;
}

export function useAccountPreferences(): AccountPreferencesContextValue {
  const ctx = useContext(AccountPreferencesContext);
  if (!ctx) throw new Error("useAccountPreferences must be used within AccountPreferencesProvider");
  return ctx;
}
