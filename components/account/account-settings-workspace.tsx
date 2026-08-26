"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { useCallback, useId } from "react";
import { cn } from "@/utils/format";
import { useUserDateFormatter } from "@/utils/user-format";
import type { Profile } from "@/lib/server/auth";
import type { User } from "@supabase/supabase-js";
import { PreferencesPanel } from "./preferences-panel";
import { ChangePasswordForm, SignOutOtherSessionsButton } from "./security-forms";
import { ActivityTimeline } from "./activity-timeline";
import type { Database } from "@/lib/supabase/types";

type AuditLogRow = Database["public"]["Tables"]["audit_logs"]["Row"];

type Section = "account" | "security" | "activity" | "preferences";

const SECTIONS: { key: Section; label: string }[] = [
  { key: "account", label: "Account" },
  { key: "security", label: "Privacy & Security" },
  { key: "activity", label: "Activity" },
  { key: "preferences", label: "Preferences" },
];

function roleLabel(role: "ADMIN" | "STAFF"): string {
  return role === "ADMIN" ? "Administrator" : "Staff";
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "??";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function SettingsNavItem({
  item,
  active,
  onClick,
}: {
  item: (typeof SECTIONS)[number];
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "w-full text-left rounded-md px-3 py-2 text-sm font-medium transition-colors",
        active
          ? "bg-surface-muted text-foreground"
          : "text-muted hover:bg-surface-muted hover:text-foreground"
      )}
    >
      {item.label}
    </button>
  );
}

export interface AccountSettingsWorkspaceProps {
  profile: Profile;
  user: User;
  activity: AuditLogRow[];
}

export function AccountSettingsWorkspace({
  profile,
  user,
  activity,
}: AccountSettingsWorkspaceProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const sectionId = useId();

  const raw = searchParams.get("section");
  const section: Section =
    raw === "security" || raw === "activity" || raw === "preferences"
      ? raw
      : "account";

  const setSection = useCallback(
    (s: Section) => {
      if (s === "account") {
        router.push("/account", { scroll: false });
      } else {
        router.push(`/account?section=${s}`, { scroll: false });
      }
    },
    [router]
  );

  const lastLogin = user.last_sign_in_at ?? null;
  const createdAt = profile.created_at ?? user.created_at ?? null;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 pb-16">
      {/* Page heading */}
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Account Settings
        </h1>
        <p className="mt-0.5 text-sm text-muted">
          Your personal workspace and application preferences.
        </p>
      </div>

      {/* Settings workspace */}
      <div className="flex flex-col gap-6 md:flex-row">
        {/* Mobile section selector */}
        <div className="md:hidden">
          <label
            htmlFor={`${sectionId}-select`}
            className="mb-1.5 block text-xs font-medium text-muted"
          >
            Section
          </label>
          <select
            id={`${sectionId}-select`}
            value={section}
            onChange={(e) => setSection(e.target.value as Section)}
            className="w-full rounded-md border border-edge-strong bg-surface px-2.5 py-2 text-sm text-foreground focus:border-muted focus:outline-none focus:ring-2 focus:ring-focus"
          >
            {SECTIONS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        {/* Desktop sidebar */}
        <nav
          aria-label="Settings"
          className="hidden w-56 shrink-0 md:block"
        >
          <ul className="space-y-0.5">
            {SECTIONS.map((s) => (
              <li key={s.key}>
                <SettingsNavItem
                  item={s}
                  active={section === s.key}
                  onClick={() => setSection(s.key)}
                />
              </li>
            ))}
          </ul>
        </nav>

        {/* Content */}
        <div className="min-w-0 flex-1 rounded-lg border border-edge bg-surface p-5 sm:p-6">
          {section === "account" && (
            <AccountSection
              profile={profile}
              user={user}
              createdAt={createdAt}
              lastLogin={lastLogin}
            />
          )}
          {section === "security" && <SecuritySection />}
          {section === "activity" && <ActivitySection rows={activity} />}
          {section === "preferences" && <PreferencesSection />}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section: Account                                                          */
/* -------------------------------------------------------------------------- */

function AccountSection({
  profile,
  user,
  createdAt,
  lastLogin,
}: {
  profile: Profile;
  user: User;
  createdAt: string | null;
  lastLogin: string | null;
}) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Account</h2>
        <p className="mt-0.5 text-xs text-muted">
          Your personal account information.
        </p>
      </div>

      <div className="flex items-center gap-4 border-t border-edge pt-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-muted text-sm font-semibold text-foreground ring-1 ring-edge">
          {initials(profile.full_name)}
        </div>
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-foreground">
            {profile.full_name}
          </p>
          <p className="text-sm text-muted">{user.email ?? "\u2014"}</p>
          <span className="mt-1 inline-flex items-center rounded-md border border-edge-strong bg-surface-muted px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted">
            {roleLabel(profile.role)}
          </span>
        </div>
      </div>

      <AccountDetails
        name={profile.full_name}
        email={user.email}
        phone={profile.phone}
        accountId={profile.id}
        createdAt={createdAt}
        lastLogin={lastLogin}
      />
    </div>
  );
}

function AccountDetails({
  name,
  email,
  phone,
  accountId,
  createdAt,
  lastLogin,
}: {
  name: string;
  email: string | null | undefined;
  phone: string | null | undefined;
  accountId: string;
  createdAt: string | null | undefined;
  lastLogin: string | null | undefined;
}) {
  const { formatDateTime } = useUserDateFormatter();

  const rows: { label: string; value: React.ReactNode }[] = [
    { label: "Name", value: name },
    { label: "Email", value: email ?? "\u2014" },
    { label: "Phone", value: phone ?? "\u2014" },
    {
      label: "Account ID",
      value: <span className="font-mono text-[12px]">{accountId}</span>,
    },
    {
      label: "Created",
      value: createdAt ? formatDateTime(createdAt) : "\u2014",
    },
    {
      label: "Last login",
      value: lastLogin ? formatDateTime(lastLogin) : "\u2014",
    },
  ];

  return (
    <dl className="grid grid-cols-1 gap-y-0.5 sm:grid-cols-2 sm:gap-x-8">
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex items-baseline justify-between gap-3 border-t border-edge py-2.5 first:border-t-0 first:pt-0 sm:flex-col sm:items-start sm:justify-start sm:gap-0 sm:border-t-0 sm:py-2.5"
        >
          <dt className="text-xs font-medium uppercase tracking-wide text-muted">
            {row.label}
          </dt>
          <dd className="text-sm text-foreground">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section: Privacy & Security                                               */
/* -------------------------------------------------------------------------- */

function SecuritySection() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-foreground">
          Privacy & Security
        </h2>
        <p className="mt-0.5 text-xs text-muted">
          Manage your password and active sessions.
        </p>
      </div>

      <div className="space-y-6 border-t border-edge pt-4">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Password
          </h3>
          <p className="mt-1 text-xs text-muted">
            Use at least 8 characters. Supabase Auth handles the hashing.
          </p>
          <div className="mt-3">
            <ChangePasswordForm />
          </div>
        </div>

        <div className="border-t border-edge pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Sessions
          </h3>
          <p className="mt-1 text-xs text-muted">
            Sign out everywhere else. This device stays signed in.
          </p>
          <div className="mt-3">
            <SignOutOtherSessionsButton />
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section: Activity                                                         */
/* -------------------------------------------------------------------------- */

function ActivitySection({ rows }: { rows: AuditLogRow[] }) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Activity</h2>
        <p className="mt-0.5 text-xs text-muted">
          Your recent activity in this workspace.
        </p>
      </div>

      <div className="border-t border-edge pt-4">
        <ActivityTimeline rows={rows} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section: Preferences                                                      */
/* -------------------------------------------------------------------------- */

function PreferencesSection() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Preferences</h2>
        <p className="mt-0.5 text-xs text-muted">
          Customize how this application looks and displays information.
        </p>
      </div>

      <div className="border-t border-edge pt-4">
        <PreferencesPanel />
      </div>
    </div>
  );
}
