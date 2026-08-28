"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  applyTheme,
  persistTheme,
  readStoredTheme,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from "@/utils/theme";

interface ThemeContextValue {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// Subscribers notified when the stored preference changes within this tab
// (the `storage` event only fires for changes made in *other* tabs).
const themeListeners = new Set<() => void>();

function subscribeToTheme(onStoreChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  themeListeners.add(onStoreChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    themeListeners.delete(onStoreChange);
  };
}

function getThemeSnapshot(): ThemePreference {
  return readStoredTheme() ?? "system";
}

function getThemeServerSnapshot(): ThemePreference {
  return "system";
}

export function notifyThemeChanged(): void {
  for (const listener of themeListeners) listener();
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // The stored preference lives in localStorage (an external store), so read it
  // with useSyncExternalStore instead of syncing it into state inside an effect.
  const preference = useSyncExternalStore(
    subscribeToTheme,
    getThemeSnapshot,
    getThemeServerSnapshot
  );

  const isInitialMount = useRef(true);

  // Apply the active preference to the document; also covers cross-tab updates.
  useEffect(() => {
    // Skip the very first effect run (initial hydration) on the account page,
    // because AccountPreferencesProvider manages the theme there and will apply
    // the correct theme after it hydrates. The inline script in <head> also
    // reads account preferences as a fallback.
    if (isInitialMount.current) {
      isInitialMount.current = false;
      if (typeof window !== "undefined" && window.location.pathname.startsWith("/account")) {
        return;
      }
    }
    applyTheme(preference);
  }, [preference]);

  // When preference is "system", actively listen to OS theme changes
  useEffect(() => {
    if (preference !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = () => applyTheme("system");
    media.addEventListener("change", onMediaChange);
    return () => media.removeEventListener("change", onMediaChange);
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    persistTheme(next);
    applyTheme(next);
    notifyThemeChanged();
  }, []);

  const value = useMemo(() => ({ preference, setPreference }), [preference, setPreference]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
