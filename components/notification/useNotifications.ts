"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { NotificationRow } from "@/lib/repositories/notification.repository";
import { showBrowserNotification } from "./browserNotifications";

const LIST_LIMIT = 20;
const MAX_ITEMS = 50;

interface UseNotificationsResult {
  notifications: NotificationRow[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  refresh: () => Promise<void>;
}

/**
 * Loads the current user's notification inbox (newest first), keeps the unread
 * count, and live-updates both through Supabase Realtime so new notifications
 * appear without a page refresh. Read-state changes sync across devices via
 * the UPDATE stream; RLS scopes every payload to the signed-in recipient.
 */
export function useNotifications(userId: string): UseNotificationsResult {
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>["channel"]> | null>(null);

  const fetchInbox = useCallback(async () => {
    const supabase = createClient();
    const [list, count] = await Promise.all([
      supabase
        .from("notifications")
        .select("*")
        .eq("recipient_id", userId)
        .order("created_at", { ascending: false })
        .limit(LIST_LIMIT),
      supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", userId)
        .is("read_at", null),
    ]);
    if (list.error) throw new Error(list.error.message);
    if (count.error) throw new Error(count.error.message);
    setNotifications((list.data ?? []) as NotificationRow[]);
    setUnreadCount(count.count ?? 0);
  }, [userId]);

  useEffect(() => {
    let cancelled = false;

    async function initialLoad() {
      try {
        await fetchInbox();
        if (!cancelled) setError(null);
      } catch {
        if (!cancelled) setError("Could not load notifications.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void initialLoad();

    // Realtime INSERT/UPDATE stream scoped to this recipient by both the
    // filter and database RLS.
    const supabase = createClient();
    const channel = supabase
      .channel(`notifications:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `recipient_id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as NotificationRow;
          setNotifications((prev) => [row, ...prev].slice(0, MAX_ITEMS));
          if (!row.read_at) setUnreadCount((c) => c + 1);
          showBrowserNotification(row.title, row.message);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "notifications",
          filter: `recipient_id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as NotificationRow;
          setNotifications((prev) =>
            prev.map((n) =>
              n.id === row.id ? { ...n, read_at: row.read_at } : n
            )
          );
          // Recount: other devices may have marked rows read concurrently.
          void supabase
            .from("notifications")
            .select("id", { count: "exact", head: true })
            .eq("recipient_id", userId)
            .is("read_at", null)
            .then(({ count }) => {
              if (!cancelled && count != null) setUnreadCount(count);
            });
        }
      )
      .subscribe();

    channelRef.current = channel;

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [userId, fetchInbox]);

  const markRead = useCallback(
    async (id: string) => {
      const target = notifications.find((n) => n.id === id);
      if (!target || target.read_at) return;
      const readAt = new Date().toISOString();
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read_at: readAt } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      const { markNotificationReadAction } = await import("@/app/actions/notification");
      const result = await markNotificationReadAction({ notificationId: id });
      if (!result.ok) {
        setError("Could not mark notification as read.");
        await fetchInbox().catch(() => undefined);
      }
    },
    [notifications, fetchInbox]
  );

  const markAllRead = useCallback(async () => {
    if (unreadCount === 0) return;
    const previous = notifications;
    const readAt = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? readAt })));
    setUnreadCount(0);
    const { markAllNotificationsReadAction } = await import("@/app/actions/notification");
    const result = await markAllNotificationsReadAction();
    if (!result.ok) {
      setError("Could not mark all notifications as read.");
      setNotifications(previous);
      await fetchInbox().catch(() => undefined);
    }
  }, [unreadCount, notifications, fetchInbox]);

  const refresh = useCallback(async () => {
    try {
      await fetchInbox();
      setError(null);
    } catch {
      setError("Could not load notifications.");
    }
  }, [fetchInbox]);

  return { notifications, unreadCount, loading, error, markRead, markAllRead, refresh };
}
