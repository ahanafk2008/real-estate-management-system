import { requireStaff } from "@/lib/server/auth";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { createClient } from "@/lib/supabase/server";
import { countUnusedRecoveryCodes } from "@/lib/server/mfa";
import { AccountPreferencesProvider } from "@/components/account/account-preferences-provider";
import { AccountSettingsWorkspace } from "@/components/account/account-settings-workspace";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const { user, profile } = await requireStaff();

  const { rows: recentActivity } = await listAuditLogs({ page: 1, pageSize: 15 });

  // MFA context for the Privacy & Security section: the verified TOTP factor
  // id comes from GoTrue, the unused recovery-code count from the
  // service-role-only table (see lib/server/mfa.ts).
  const supabase = await createClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verifiedFactorId =
    (factors?.totp ?? []).find((factor) => factor.status === "verified")?.id ?? null;
  const recoveryCodesRemaining = profile.mfa_enrolled_at
    ? await countUnusedRecoveryCodes(user.id)
    : 0;

  return (
    <AccountPreferencesProvider>
      <AccountSettingsWorkspace
        profile={profile}
        user={user}
        activity={recentActivity}
        mfa={{
          enrolled: profile.mfa_enrolled_at !== null,
          factorId: verifiedFactorId,
          recoveryCodesRemaining,
        }}
      />
    </AccountPreferencesProvider>
  );
}
