import { requireStaff } from "@/lib/server/auth";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { listAuditLogs } from "@/lib/repositories/audit.repository";
import { ChangePasswordForm, SignOutOtherSessionsButton } from "./SecurityForms";
import { PreferencesPanel } from "./PreferencesPanel";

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

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString();
}

export default async function AccountPage() {
  const { user, profile } = await requireStaff();

  // RLS scopes audit_logs to the current owner, so this query only ever
  // returns rows belonging to the signed-in user.
  const { rows: recentActivity } = await listAuditLogs({ page: 1, pageSize: 10 });

  const lastLogin = user.last_sign_in_at ?? null;
  const createdAt = profile.created_at ?? user.created_at ?? null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Account"
        subtitle="Your profile, security, preferences, and activity"
        backHref="/dashboard"
      />

      {/* PROFILE */}
      <Card>
        <CardHeader
          title="Profile"
          description="Your basic information."
        />
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-surface-muted text-lg font-semibold text-foreground">
            {initials(profile.full_name)}
          </div>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-foreground">{profile.full_name}</p>
            <p className="mt-0.5 text-sm text-muted">{roleLabel(profile.role)}</p>
          </div>
        </div>
        <dl className="divide-y divide-edge border-t border-edge">
          <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-muted">Name</dt>
            <dd className="font-medium text-foreground">{profile.full_name}</dd>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-muted">Email</dt>
            <dd className="font-medium text-foreground">{user.email ?? "—"}</dd>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-muted">Phone</dt>
            <dd className="font-medium text-foreground">{profile.phone ?? "—"}</dd>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-muted">Account ID</dt>
            <dd className="font-mono text-[12px] text-foreground">{profile.id}</dd>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-muted">Created</dt>
            <dd className="font-medium text-foreground">{formatDate(createdAt)}</dd>
          </div>
        </dl>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* SECURITY */}
        <Card>
          <CardHeader
            title="Security"
            description="Manage your password and active sessions."
          />
          <div className="space-y-5 p-4">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Change password</h3>
              <div className="mt-2">
                {/* imported in client wrapper below */}
                <ClientSecurityForms />
              </div>
            </div>
            <div className="border-t border-edge pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Sign out other devices</h3>
              <p className="mt-1 text-xs text-muted">End every other active session. You stay signed in here.</p>
              <div className="mt-2">
                <ClientSignOutOtherButton />
              </div>
            </div>
            <div className="border-t border-edge pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Last login</h3>
              <p className="mt-1 text-sm text-foreground">{formatDate(lastLogin)}</p>
            </div>
          </div>
        </Card>

        {/* PREFERENCES */}
        <Card>
          <CardHeader
            title="Preferences"
            description="Theme, timezone, and date format. Saved on this device."
          />
          <div className="p-4">
            <ClientPreferencesPanel />
          </div>
        </Card>
      </div>

      {/* ACTIVITY */}
      <Card>
        <CardHeader
          title="Activity"
          description="Your most recent actions in this ERP."
        />
        {recentActivity.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted">No activity yet.</p>
        ) : (
          <ul className="divide-y divide-edge">
            {recentActivity.map((row) => (
              <li key={row.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    {row.summary ?? `${row.action} ${row.entity_type}`}
                  </p>
                  <p className="text-xs text-muted">
                    {row.action} · {row.entity_type}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-muted">{formatDate(row.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

// These wrappers exist so the server component can render the client form
// components without an extra file in the route segment.
function ClientSecurityForms() {
  return <ChangePasswordForm />;
}

function ClientSignOutOtherButton() {
  return <SignOutOtherSessionsButton />;
}

function ClientPreferencesPanel() {
  return <PreferencesPanel />;
}
