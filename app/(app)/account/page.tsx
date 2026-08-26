import { requireStaff } from "@/lib/server/auth";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";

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

export default async function AccountPage() {
  const { user, profile } = await requireStaff();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Account"
        subtitle="Your profile and account information"
        backHref="/dashboard"
      />

      <Card>
        <CardHeader
          title="Profile"
          description="Basic information about your account."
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
            <dt className="text-muted">Account name</dt>
            <dd className="font-medium text-foreground">{profile.full_name}</dd>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-muted">Account email</dt>
            <dd className="font-medium text-foreground">{user.email ?? "—"}</dd>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-muted">Account role</dt>
            <dd className="font-medium text-foreground">{roleLabel(profile.role)}</dd>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-muted">Account ID</dt>
            <dd className="font-mono text-[12px] text-foreground">{profile.id}</dd>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-muted">Phone</dt>
            <dd className="font-medium text-foreground">{profile.phone ?? "—"}</dd>
          </div>
        </dl>
      </Card>

      <Card>
        <CardHeader
          title="Account management"
          description="Additional account settings will be available here in a future update."
        />
        <div className="px-4 py-3 text-sm text-muted">
          Editing your profile, changing your password, and other account management features are coming soon.
        </div>
      </Card>
    </div>
  );
}
