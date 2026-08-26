import { requireStaff } from "@/lib/server/auth";
import { PageHeader } from "@/components/ui/page-header";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { ChangePasswordForm, SignOutOtherSessionsButton } from "@/components/account/security-forms";
import { PreferencesPanel } from "@/components/account/preferences-panel";
import { ProfileFacts } from "@/components/account/profile-facts";
import { ActivityTimeline } from "@/components/account/activity-timeline";
import { AccountPreferencesProvider } from "@/components/account/account-preferences-provider";

export const dynamic = "force-dynamic";

function roleLabel(role: "ADMIN" | "STAFF"): string {
  return role === "ADMIN" ? "Administrator" : "Staff";
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "??";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

interface SectionProps {
  id: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}

function Section({ id, title, description, children }: SectionProps) {
  return (
    <section aria-labelledby={id} className="border-b border-edge py-6 first:pt-0 last:border-b-0">
      <header className="mb-4 flex flex-col gap-0.5">
        <h2 id={id} className="text-sm font-semibold text-foreground">
          {title}
        </h2>
        {description ? <p className="text-xs text-muted">{description}</p> : null}
      </header>
      {children}
    </section>
  );
}

export default async function AccountPage() {
  const { user, profile } = await requireStaff();

  // RLS scopes audit_logs to the current owner; the query is safe by
  // construction. We only read the last 15 rows for the timeline preview.
  const { rows: recentActivity } = await listAuditLogs({ page: 1, pageSize: 15 });

  const lastLogin = user.last_sign_in_at ?? null;
  const createdAt = profile.created_at ?? user.created_at ?? null;

  return (
    <AccountPreferencesProvider>
      <div className="mx-auto w-full max-w-3xl space-y-6 pb-16">
        <PageHeader
          title="Account"
          subtitle="Your personal workspace and application preferences."
          backHref="/dashboard"
        />

        {/* PROFILE */}
        <div className="rounded-lg border border-edge bg-surface p-5 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-surface-muted text-base font-semibold text-foreground ring-1 ring-edge">
              {initials(profile.full_name)}
            </div>
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold text-foreground">{profile.full_name}</p>
              <p className="text-sm text-muted">{user.email ?? "—"}</p>
              <span className="mt-2 inline-flex items-center rounded-md border border-edge-strong bg-surface-muted px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted">
                {roleLabel(profile.role)}
              </span>
            </div>
          </div>

          <div className="mt-6 border-t border-edge pt-4">
            <ProfileFacts
              name={profile.full_name}
              email={user.email}
              phone={profile.phone}
              accountId={profile.id}
              createdAt={createdAt}
              lastLogin={lastLogin}
            />
          </div>
        </div>

        {/* SETTINGS */}
        <div className="rounded-lg border border-edge bg-surface p-5 sm:p-6">
          <Section id="security" title="Security" description="Password and active sessions.">
            <div className="grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Password</h3>
                <p className="mt-1 text-xs text-muted">Use at least 8 characters. Supabase Auth handles the hashing.</p>
                <div className="mt-3">
                  <ChangePasswordForm />
                </div>
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Sessions</h3>
                <p className="mt-1 text-xs text-muted">Sign out everywhere else. This device stays signed in.</p>
                <div className="mt-3">
                  <SignOutOtherSessionsButton />
                </div>
              </div>
            </div>
          </Section>

          <Section
            id="preferences"
            title="Preferences"
            description="Theme, timezone, and date format. Saved on this device."
          >
            <PreferencesPanel />
          </Section>
        </div>

        {/* ACTIVITY */}
        <div className="rounded-lg border border-edge bg-surface p-5 sm:p-6">
          <Section
            id="activity"
            title="Activity"
            description="Your most recent actions in this ERP."
          >
            <ActivityTimeline rows={recentActivity} />
          </Section>
        </div>
      </div>
    </AccountPreferencesProvider>
  );
}
