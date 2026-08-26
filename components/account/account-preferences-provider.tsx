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

interface AccountPreferencesContextValue {
  preferences: AccountPreferences;
  setPreference: <K extends AccountPreferenceKey>(key: K, value: AccountPreferences[K]) => void;
  resetPreferences: () => void;
}

const AccountPreferencesContext = createContext<AccountPreferencesContextValue | null>(null);

const listeners = new Set<() => void>();

// Cache the parsed snapshot keyed by the raw localStorage string. React's
// useSyncExternalStore compares snapshots with Object.is, so getSnapshot must
// return the SAME object reference whenever the underlying value has not
// changed. Parsing fresh on every call would create a new object each time and
// trigger an infinite re-render loop.
let cachedRaw: string | null | undefined = undefined;
let cachedSnapshot: AccountPreferences | null = null;

function readRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ACCOUNT_PREFERENCES_STORAGE_KEY);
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
  if (raw === cachedRaw && cachedSnapshot !== null) {
    return cachedSnapshot;
  }
  // The raw value changed (or this is the first read). Parse once and cache the
  // resulting object so subsequent calls with the same raw return it verbatim.
  // readAccountPreferences handles invalid JSON and bad values by falling back
  // to defaults, so the cached snapshot is always a valid AccountPreferences.
  cachedSnapshot = readAccountPreferences();
  cachedRaw = raw;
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

  // Mirror theme into the existing ThemeProvider's storage key so the
  // header switcher and any other theme-aware component stays in sync.
  useEffect(() => {
    persistTheme(preferences.theme);
    applyTheme(preferences.theme);
  }, [preferences.theme]);

  const setPreference = useCallback(
    <K extends AccountPreferenceKey>(key: K, value: AccountPreferences[K]) => {
      const next = updateAccountPreference(readAccountPreferences(), key, value);
      writeAccountPreferences(next);
      if (key === "theme") {
        // Apply immediately for snappier UI; the effect above will also run
        // because preferences.theme changes.
        applyTheme(value as AccountPreferences["theme"]);
      }
      notify();
    },
    [],
  );

  const resetPreferences = useCallback(() => {
    writeAccountPreferences(DEFAULT_PREFERENCES);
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
