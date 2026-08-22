"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { cn, formatDateTime } from "@/utils/format";
import { Icon } from "@/components/layout/icons";
import { useNotifications } from "./useNotifications";
import {
  browserNotificationStatus,
  browserNotificationsEnabled,
  browserNotificationsSupported,
  disableBrowserNotifications,
  enableBrowserNotifications,
  type BrowserNotificationStatus,
} from "./browserNotifications";

/**
 * Header notification bell: unread badge, dropdown inbox (title, message,
 * timestamp, read state), mark-read / mark-all-read, and deep links to the
 * relevant existing pages. Entirely optional browser notifications are
 * toggled from the panel footer; a denial never affects the in-app bell.
 */
export function NotificationBell({ userId }: { userId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const { notifications, unreadCount, loading, error, markRead, markAllRead } = useNotifications(userId);
  const [open, setOpen] = useState(false);
  const [browserStatus, setBrowserStatus] = useState<BrowserNotificationStatus>("default");
  const [browserEnabled, setBrowserEnabled] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  function handleToggleOpen() {
    const next = !open;
    setOpen(next);
    if (next) {
      // Permission state lives outside React; read it when the panel opens
      // (event handler, not an effect) so server and initial client renders
      // stay identical for hydration.
      setBrowserStatus(browserNotificationStatus());
      setBrowserEnabled(browserNotificationsEnabled());
    }
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function handleItemClick(id: string, linkPath: string | null) {
    setOpen(false);
    void markRead(id);
    if (linkPath && linkPath !== pathname) router.push(linkPath);
  }

  async function toggleBrowserNotifications() {
    if (!browserNotificationsSupported()) return;
    if (browserEnabled) {
      disableBrowserNotifications();
      setBrowserEnabled(false);
      return;
    }
    const granted = await enableBrowserNotifications();
    setBrowserEnabled(granted);
    setBrowserStatus(browserNotificationStatus());
  }

  const browserToggleLabel = !browserNotificationsSupported()
    ? null
    : browserStatus === "denied"
      ? "Desktop alerts blocked in this browser"
      : browserEnabled
        ? "Desktop alerts on"
        : "Enable desktop alerts";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={handleToggleOpen}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ""}`}
        aria-expanded={open}
        aria-haspopup="true"
        className="relative rounded-md p-2 text-muted hover:bg-surface-muted hover:text-foreground"
      >
        <Icon name="bell" className="h-5 w-5" />
        {unreadCount > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-danger-foreground">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          className="fixed inset-x-3 top-14 z-50 max-h-[70vh] overflow-hidden rounded-md border border-edge bg-surface shadow-xl sm:absolute sm:inset-x-auto sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 sm:max-w-[calc(100vw-2rem)]"
          role="dialog"
          aria-label="Notifications"
        >
          <div className="flex items-center justify-between border-b border-edge px-3 py-2">
            <p className="text-sm font-semibold text-foreground">
              Notifications{unreadCount > 0 ? <span className="ml-1.5 text-xs font-normal text-muted">{unreadCount} unread</span> : null}
            </p>
            <button
              type="button"
              onClick={() => void markAllRead()}
              disabled={unreadCount === 0}
              className="rounded px-1.5 py-1 text-xs font-medium text-muted hover:bg-surface-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
            >
              Mark all read
            </button>
          </div>

          <div className="max-h-[calc(70vh-5.5rem)] overflow-y-auto sm:max-h-80">
            {loading ? (
              <p className="px-3 py-6 text-center text-xs text-muted">Loading…</p>
            ) : error ? (
              <p className="px-3 py-6 text-center text-xs text-danger">{error}</p>
            ) : notifications.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted">No notifications yet.</p>
            ) : (
              <ul>
                {notifications.map((n) => (
                  <li key={n.id} className="border-b border-edge last:border-b-0">
                    <Link
                      href={n.link_path ?? "#"}
                      onClick={(e) => {
                        e.preventDefault();
                        handleItemClick(n.id, n.link_path);
                      }}
                      className={cn(
                        "block px-3 py-2.5 transition-colors hover:bg-surface-muted",
                        !n.read_at && "bg-surface-muted/60"
                      )}
                    >
                      <span className="flex items-start gap-2">
                        <span
                          aria-hidden
                          className={cn(
                            "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                            n.read_at ? "bg-transparent" : "bg-accent"
                          )}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className={cn("truncate text-sm", n.read_at ? "font-normal text-muted" : "font-semibold text-foreground")}>
                              {n.title}
                            </span>
                            <span className="shrink-0 text-[11px] text-subtle">{formatDateTime(n.created_at)}</span>
                          </span>
                          <span className="mt-0.5 block line-clamp-2 text-xs text-muted">{n.message}</span>
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {browserToggleLabel !== null ? (
            <div className="border-t border-edge px-3 py-2">
              <button
                type="button"
                onClick={() => void toggleBrowserNotifications()}
                disabled={browserStatus === "denied"}
                className={cn(
                  "text-left text-xs font-medium",
                  browserStatus === "denied" ? "cursor-default text-subtle" : "text-muted hover:text-foreground"
                )}
                title={
                  browserStatus === "denied"
                    ? "Permission was denied; the in-app bell keeps working."
                    : undefined
                }
              >
                {browserToggleLabel}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
