import { requireStaff } from "@/lib/server/auth";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { AccountPreferencesProvider } from "@/components/account/account-preferences-provider";
import { AccountSettingsWorkspace } from "@/components/account/account-settings-workspace";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const { user, profile } = await requireStaff();

  const { rows: recentActivity } = await listAuditLogs({ page: 1, pageSize: 15 });

  return (
    <AccountPreferencesProvider>
      <AccountSettingsWorkspace
        profile={profile}
        user={user}
        activity={recentActivity}
      />
    </AccountPreferencesProvider>
  );
}
