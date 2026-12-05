import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { listActiveAdmins, listPromotableStaff } from "@/lib/repositories/profile.repository";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { AppearanceSettings } from "@/components/theme/appearance-settings";
import { PromoteStaffCard } from "@/components/settings/promote-staff-card";
import { StatusPill } from "@/components/ui/status-pill";
import { Icon } from "@/components/layout/icons";
import { buttonVariants } from "@/components/ui/button-styles";
import packageJson from "../../../package.json";

export const dynamic = "force-dynamic";

/**
 * Settings Hub — a navigation surface over capabilities that already exist.
 *
 * `/account` remains the personal account workspace (profile, password,
 * recovery email, sessions, activity, preferences) and is the authoritative
 * implementation; this page links into it via the existing `?section=`
 * deep links. Coming-soon entries are informational only — no backend is
 * implied or scaffolded.
 */

const APP_VERSION = packageJson.version;

const ENVIRONMENT_LABEL =
  process.env.NODE_ENV === "production"
    ? "Production"
    : process.env.NODE_ENV === "development"
      ? "Development"
      : "Unknown";

/*
 * Local outline icons (heroicons outline, matching the stroke style of
 * components/layout/icons.tsx) for concepts the shared set does not cover.
 */
function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
      />
    </svg>
  );
}

function EnvelopeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75"
      />
    </svg>
  );
}

function MonitorIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25"
      />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"
      />
    </svg>
  );
}

const ROW_ICON_CLASSES =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-edge bg-surface text-muted transition-colors group-hover:border-edge-strong group-hover:text-foreground";

/**
 * Navigational row — title, optional description, and a forward arrow.
 * Renders as a whole-row link so the target route stays the single source
 * of truth (no client-side authorization here; routes stay server-guarded).
 */
function RowLink({
  href,
  icon,
  title,
  description,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-3 px-4 py-3 text-sm transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
    >
      <span className={ROW_ICON_CLASSES} aria-hidden>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium break-words text-foreground">{title}</span>
        {description ? <span className="mt-0.5 block text-xs break-words text-muted">{description}</span> : null}
      </span>
      <Icon name="arrow" className="h-3.5 w-3.5 shrink-0 text-subtle transition-colors group-hover:text-foreground" />
    </Link>
  );
}

/**
 * Informational row — deliberately NOT a link. `comingSoon` renders the
 * neutral "Coming soon" pill where a navigational row would show an arrow,
 * so planned capabilities read as intentional, not broken.
 */
function RowInfo({
  icon,
  title,
  description,
  comingSoon = false,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  comingSoon?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-3 text-sm">
      <span className={ROW_ICON_CLASSES} aria-hidden>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium break-words text-foreground">{title}</span>
        {description ? <span className="mt-0.5 block break-words text-xs text-muted">{description}</span> : null}
      </span>
      {comingSoon ? <StatusPill label="Coming soon" tone="neutral" /> : null}
    </div>
  );
}

/**
 * Action row — informational row paired with a button-style link on the right.
 * Used for the admin data export: the anchor points directly at the export
 * endpoint, which streams the archive as a download (browser-native, no
 * client-side JavaScript required).
 */
function RowAction({
  href,
  icon,
  title,
  description,
  actionLabel,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  description?: string;
  actionLabel: string;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-3 text-sm">
      <span className={ROW_ICON_CLASSES} aria-hidden>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium break-words text-foreground">{title}</span>
        {description ? <span className="mt-0.5 block break-words text-xs text-muted">{description}</span> : null}
      </span>
      <a href={href} className={buttonVariants("primary", "sm")}>
        {actionLabel}
      </a>
    </div>
  );
}

export default async function SettingsPage() {
  const { user, profile } = await requireStaff();
  const admins = await listActiveAdmins();
  const isAdmin = profile.role === "ADMIN";
  // Promotion candidates are only read for ADMIN users (Batch 4Q); STAFF
  // never sees the promotion surface, so the query is skipped for them.
  const promotableStaff = isAdmin ? await listPromotableStaff() : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        subtitle="Your account, appearance, and application preferences."
        backHref="/dashboard"
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            eyebrow="Personal"
            title="Account"
            description="Your profile, security, and preferences live in your account workspace."
          />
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
              <dt className="text-muted">Email</dt>
              <dd className="font-medium text-foreground">{user.email ?? "—"}</dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Phone</dt>
              <dd className="font-medium text-foreground">{profile.phone ?? "—"}</dd>
            </div>
          </dl>
          <div className="border-t border-edge-soft px-4 py-3 sm:px-5">
            <Link href="/account" className={buttonVariants("primary", "sm")}>
              Open Account Settings
              <Icon name="arrow" className="h-3.5 w-3.5" />
            </Link>
          </div>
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

      <Card>
        <CardHeader
          title="Appearance"
          description="Choose how the application looks. Your selection is saved on this device and applied immediately."
        />
        <div className="p-4">
          <AppearanceSettings />
        </div>
      </Card>

      {isAdmin ? (
        <PromoteStaffCard staff={promotableStaff} currentUserId={user.id} />
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Security"
            description="Password, recovery email, and session controls are managed in your account workspace."
          />
          <div className="divide-y divide-edge">
            <RowLink
              href="/account?section=security"
              icon={<LockIcon />}
              title="Change password"
              description="Update your password with email verification."
            />
            <RowLink
              href="/account?section=security"
              icon={<EnvelopeIcon />}
              title="Recovery email"
              description="Add or verify a backup email for account recovery."
            />
            <RowLink
              href="/account?section=security"
              icon={<Icon name="signout" className="h-4 w-4" />}
              title="Sign out other sessions"
              description="Sign out of REMS on your other devices."
            />
            <RowLink
              href="/account?section=security"
              icon={<ShieldIcon />}
              title="Two-factor authentication"
              description="Set up an authenticator app (TOTP) and manage recovery codes."
            />
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Notification delivery"
            description="Notifications are available today through the bell in the top bar."
          />
          <div className="divide-y divide-edge">
            <RowInfo
              icon={<Icon name="bell" className="h-4 w-4" />}
              title="In-app notifications"
              description="Enabled. New updates appear in the notification bell in the application header."
            />
            <RowInfo
              icon={<MonitorIcon />}
              title="Browser notifications"
              description="Managed from the notification bell panel. Enable or disable desktop alerts there."
            />
            <RowLink
              href="/settings/notifications"
              icon={<EnvelopeIcon />}
              title="Notification preferences"
              description="Choose which events are delivered to your notification bell."
            />
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Data & Records"
            description="Your activity history and the records available to your role."
          />
          <div className="divide-y divide-edge">
            {isAdmin ? (
              <>
                <RowLink
                  href="/audit-logs"
                  icon={<Icon name="clock" className="h-4 w-4" />}
                  title="Audit Logs"
                  description="The full activity trail across the application."
                />
                <RowLink
                  href="/trash"
                  icon={<Icon name="trash" className="h-4 w-4" />}
                  title="Trash & Recovery"
                  description="Restore or purge soft-deleted records."
                />
                <RowAction
                  href="/api/export"
                  icon={<Icon name="download" className="h-4 w-4" />}
                  title="Data export"
                  description="Download joined business reports (customers, sales, installments, payments, charges, refunds) as CSV files in a ZIP archive."
                  actionLabel="Export data"
                />
              </>
            ) : null}
            <RowLink
              href="/account?section=activity"
              icon={<Icon name="list" className="h-4 w-4" />}
              title="My Activity"
              description="Recent actions recorded under your account."
            />
          </div>
        </Card>

        <Card>
          <CardHeader title="System" description="Read-only information about this deployment." />
          <dl className="divide-y divide-edge">
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Version</dt>
              <dd className="font-mono text-[12.5px] font-medium text-foreground">{APP_VERSION}</dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <dt className="text-muted">Environment</dt>
              <dd className="font-mono text-[12.5px] font-medium text-foreground">{ENVIRONMENT_LABEL}</dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}