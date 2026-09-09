import { requireStaff } from "@/lib/server/auth";
import { getMyNotificationPreferences } from "@/lib/services/notification.service";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/layout/icons";
import { NotificationPreferencesForm } from "@/components/notification/notification-preferences-form";

export const dynamic = "force-dynamic";

/**
 * Notification preferences — per-user enable/disable of the notification
 * categories that already exist in the system (NOTIFICATION_TYPES). Stored in
 * Supabase (notification_preferences, migration 00060) so they survive
 * logout/device changes; the bell panel and its behavior are untouched.
 */
export default async function NotificationPreferencesPage() {
  await requireStaff();
  const preferences = await getMyNotificationPreferences();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notification preferences"
        subtitle="Choose which events are delivered to your notification bell."
        backHref="/settings"
      />

      {/*
       * Subtle intro note — explains the scope (per-account, all devices) and
       * the suppression guarantee (disabled categories never enter the inbox).
       */}
      <div className="flex items-start gap-2.5 rounded-[10px] border border-edge-soft bg-surface px-4 py-3">
        <span
          aria-hidden
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-edge-soft bg-surface-muted text-subtle"
        >
          <Icon name="bell" className="h-3.5 w-3.5" />
        </span>
        <p className="pt-0.5 text-[12.5px] leading-relaxed text-muted">
          These preferences apply to your account on every device. Disabled categories are blocked
          before notifications enter your inbox.
        </p>
      </div>

      <Card>
        <CardHeader
          title="Notification categories"
          description={`${preferences.length} notification types · saved automatically as you toggle`}
        />
        <div className="border-t border-edge-soft">
          <NotificationPreferencesForm preferences={preferences} />
        </div>
      </Card>
    </div>
  );
}
