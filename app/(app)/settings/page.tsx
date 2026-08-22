import { requireStaff } from "@/lib/server/auth";
import { listActiveAdmins } from "@/lib/repositories/profile.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { AppearanceSettings } from "@/components/theme/appearance-settings";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { profile } = await requireStaff();
  const admins = await listActiveAdmins();

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" subtitle="Your account and team" backHref="/dashboard" />
      <Card>
        <CardHeader
          title="Appearance"
          description="Choose how the application looks. Your selection is saved on this device and applied immediately."
        />
        <div className="p-4">
          <AppearanceSettings />
        </div>
      </Card>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="My account" />
          <dl className="divide-y divide-edge">
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Name</dt>
              <dd className="font-medium text-foreground">{profile.full_name}</dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Role</dt>
              <dd className="font-medium text-foreground">{profile.role}</dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Phone</dt>
              <dd className="font-medium text-foreground">{profile.phone ?? "—"}</dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardHeader title={`Active admins (${admins.length})`} />
          {admins.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted">No active admins found.</p>
          ) : (
            <ul className="divide-y divide-edge">
              {admins.map((a) => (
                <li key={a.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                  <span className="font-medium text-foreground">{a.full_name}</span>
                  <span className="text-xs text-muted">ADMIN</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}