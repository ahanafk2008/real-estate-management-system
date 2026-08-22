"use client";

/**
 * Optional browser (Notification API) support for the notification bell.
 *
 * Rules implemented here:
 *  - permission is requested ONLY when the user explicitly enables the toggle;
 *  - a denial never affects the in-app bell — callers must treat this module
 *    as best-effort and fail soft everywhere;
 *  - no repeated prompting: once denied, we never call requestPermission again
 *    (browsers ignore it anyway);
 *  - unsupported environments simply report "unsupported" and do nothing.
 *
 * The enable/disable preference is per-device (localStorage), which matches
 * the per-device nature of browser notification permissions.
 */

const PREF_KEY = "notifications.browser.enabled";

export type BrowserNotificationStatus = "unsupported" | "default" | "granted" | "denied";

export function browserNotificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function browserNotificationStatus(): BrowserNotificationStatus {
  if (!browserNotificationsSupported()) return "unsupported";
  return Notification.permission as BrowserNotificationStatus;
}

export function browserNotificationsEnabled(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(PREF_KEY) === "1";
  } catch {
    return false;
  }
}

/** Enables browser notifications; asks for permission at most on this call. */
export async function enableBrowserNotifications(): Promise<boolean> {
  if (!browserNotificationsSupported()) return false;
  let granted = Notification.permission === "granted";
  if (Notification.permission === "default") {
    try {
      const result = await Notification.requestPermission();
      granted = result === "granted";
    } catch {
      granted = false;
    }
  }
  try {
    if (granted) {
      window.localStorage.setItem(PREF_KEY, "1");
    } else {
      window.localStorage.removeItem(PREF_KEY);
    }
  } catch {
    // storage unavailable (private mode etc.) — session-only behavior is fine
    if (!granted) return false;
  }
  return granted;
}

export function disableBrowserNotifications(): void {
  try {
    window.localStorage.removeItem(PREF_KEY);
  } catch {
    // nothing to clean up
  }
}

/**
 * Shows a browser notification if (and only if) the user enabled the feature
 * AND permission is granted. Silent no-op otherwise — never throws.
 */
export function showBrowserNotification(title: string, body: string): void {
  try {
    if (!browserNotificationsEnabled()) return;
    if (!browserNotificationsSupported() || Notification.permission !== "granted") return;
    new Notification(title, { body, tag: "rems-notifications" });
  } catch {
    // best effort only
  }
}
