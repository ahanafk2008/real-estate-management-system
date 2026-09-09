"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { useCallback, useId, useState, useTransition } from "react";
import { cn } from "@/utils/format";
import { useUserDateFormatter } from "@/utils/user-format";
import type { Profile } from "@/lib/server/auth";
import type { User } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { Input, Field } from "@/components/ui/input";
import { updateProfileAction } from "@/app/actions/account";
import { PreferencesPanel } from "./preferences-panel";
import { ChangePasswordForm, SignOutOtherSessionsButton, RecoveryEmailForm } from "./security-forms";
import { MfaSecurityCard } from "./mfa-security-card";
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
  /** MFA context resolved server-side on the account page. */
  mfa: { enrolled: boolean; factorId: string | null; recoveryCodesRemaining: number };
}

export function AccountSettingsWorkspace({
  profile,
  user,
  activity,
  mfa,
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
    <div className="w-full space-y-6 pb-16">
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
          {section === "security" && <SecuritySection email={user.email} recoveryEmail={profile.recovery_email} recoveryEmailVerifiedAt={profile.recovery_email_verified_at} mfa={mfa} />}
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
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(profile.full_name);
  const [displayPhone, setDisplayPhone] = useState(profile.phone ?? "");
  const [draftName, setDraftName] = useState(profile.full_name);
  const [draftPhone, setDraftPhone] = useState(profile.phone ?? "");
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; phone?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function openEdit() {
    setDraftName(displayName);
    setDraftPhone(displayPhone);
    setFieldErrors({});
    setSubmitError(null);
    setNotice(null);
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setFieldErrors({});
    setSubmitError(null);
    setNotice(null);
  }

  function handleSave() {
    // Client-side validation happens BEFORE the request is sent; the server
    // action re-validates as the authoritative check.
    const nameError = !draftName.trim()
      ? "Name is required."
      : draftName.trim().length > 200
        ? "Name must be at most 200 characters."
        : "";
    const phoneError = !draftPhone.trim()
      ? "Phone number is required."
      : draftPhone.trim().length > 30
        ? "Phone must be at most 30 characters."
        : "";
    const next = { name: nameError || undefined, phone: phoneError || undefined };
    setFieldErrors(next);
    if (nameError || phoneError) return;

    setSubmitError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await updateProfileAction({ fullName: draftName, phone: draftPhone });
      if (result.ok) {
        setDisplayName(result.data.fullName);
        setDisplayPhone(result.data.phone);
        setEditing(false);
        setFieldErrors({});
        setNotice("Your profile has been updated.");
      } else {
        setSubmitError(result.error.message);
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Account</h2>
          <p className="mt-0.5 text-xs text-muted">
            Your personal account information.
          </p>
        </div>
        {editing ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={cancelEdit} disabled={pending}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleSave}
              disabled={pending}
              aria-busy={pending}
            >
              {pending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" size="sm" onClick={openEdit}>
            Edit
          </Button>
        )}
      </div>

      <div className="flex items-center gap-4 border-t border-edge pt-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-muted text-sm font-semibold text-foreground ring-1 ring-edge">
          {initials(displayName)}
        </div>
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-foreground">
            {displayName}
          </p>
          <p className="text-sm text-muted">{user.email ?? "\u2014"}</p>
          <span className="mt-1 inline-flex items-center rounded-md border border-edge-strong bg-surface-muted px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted">
            {roleLabel(profile.role)}
          </span>
        </div>
      </div>

      <AccountDetails
        name={editing ? draftName : displayName}
        email={user.email}
        phone={editing ? draftPhone : displayPhone}
        accountId={profile.id}
        createdAt={createdAt}
        lastLogin={lastLogin}
        editing={editing}
        disabled={pending}
        fieldErrors={fieldErrors}
        onNameChange={(v) => {
          setDraftName(v);
          if (fieldErrors.name) setFieldErrors((e) => ({ ...e, name: undefined }));
        }}
        onPhoneChange={(v) => {
          setDraftPhone(v);
          if (fieldErrors.phone) setFieldErrors((e) => ({ ...e, phone: undefined }));
        }}
      />

      {submitError ? (
        <p
          role="alert"
          aria-live="polite"
          className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          {submitError}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          aria-live="polite"
          className="rounded-md border border-success/30 bg-success-soft px-3 py-2 text-sm text-success"
        >
          {notice}
        </p>
      ) : null}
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
  editing,
  disabled,
  fieldErrors,
  onNameChange,
  onPhoneChange,
}: {
  name: string;
  email: string | null | undefined;
  phone: string;
  accountId: string;
  createdAt: string | null | undefined;
  lastLogin: string | null | undefined;
  editing: boolean;
  disabled: boolean;
  fieldErrors: { name?: string; phone?: string };
  onNameChange: (v: string) => void;
  onPhoneChange: (v: string) => void;
}) {
  const { formatDateTime } = useUserDateFormatter();

  if (editing) {
    return (
      <div className="space-y-4">
        <Field label="Name" htmlFor="account-name" error={fieldErrors.name}>
          <Input
            id="account-name"
            name="fullName"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            disabled={disabled}
            autoComplete="name"
            maxLength={200}
            aria-invalid={fieldErrors.name ? true : undefined}
          />
        </Field>
        <Field label="Phone" htmlFor="account-phone" error={fieldErrors.phone}>
          <Input
            id="account-phone"
            name="phone"
            value={phone}
            onChange={(e) => onPhoneChange(e.target.value)}
            disabled={disabled}
            autoComplete="tel"
            maxLength={30}
            aria-invalid={fieldErrors.phone ? true : undefined}
          />
        </Field>

        {/* Read-only fields stay read-only in edit mode */}
        <dl className="grid grid-cols-1 gap-y-0.5 pt-1 sm:grid-cols-2 sm:gap-x-8">
          <AccountDetailRow label="Email" value={email ?? "\u2014"} />
          <AccountDetailRow
            label="Account ID"
            value={<span className="font-mono text-[12px]">{accountId}</span>}
          />
          <AccountDetailRow
            label="Created"
            value={createdAt ? formatDateTime(createdAt) : "\u2014"}
          />
          <AccountDetailRow
            label="Last login"
            value={lastLogin ? formatDateTime(lastLogin) : "\u2014"}
          />
        </dl>
      </div>
    );
  }

  const rows: { label: string; value: React.ReactNode }[] = [
    { label: "Name", value: name },
    { label: "Email", value: email ?? "\u2014" },
    { label: "Phone", value: phone || "\u2014" },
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
        <AccountDetailRow key={row.label} label={row.label} value={row.value} />
      ))}
    </dl>
  );
}

function AccountDetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-edge py-2.5 first:border-t-0 first:pt-0 sm:flex-col sm:items-start sm:justify-start sm:gap-0 sm:border-t-0 sm:py-2.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">
        {label}
      </dt>
      <dd className="text-sm text-foreground">{value}</dd>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section: Privacy & Security                                               */
/* -------------------------------------------------------------------------- */

/* Local stroke-style icons matching the application's Meridian icon set. */
function KeyIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="h-[18px] w-[18px]"
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z"
      />
    </svg>
  );
}

function DevicesIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="h-[18px] w-[18px]"
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25"
      />
    </svg>
  );
}

function MailIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="h-[18px] w-[18px]"
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75"
      />
    </svg>
  );
}

function ArrowIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className={className}
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M17.25 8.25L21 12m0 0l-3.75 3.75M21 12H3"
      />
    </svg>
  );
}

/** Compact, visually distinct security option card used across Privacy & Security. */
function SecurityCard({
  icon,
  title,
  description,
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-[10px] border border-edge-soft bg-surface-raised">
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-edge-soft bg-surface-muted text-accent">
            {icon}
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p>
          </div>
        </div>
        {action ? <div className="shrink-0 sm:justify-self-end">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * Recovery Email — shown when no verified recovery email exists.
 */
function RecoveryEmailNotConfigured() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="space-y-1.5 rounded-md border border-edge bg-surface px-3 py-3 text-xs text-muted"
    >
      <p className="font-medium text-foreground">Recovery email is not configured yet.</p>
      <p>
        Add a recovery email to help regain access if you lose access to your primary email.
      </p>
    </div>
  );
}


function SecuritySection({
  email,
  recoveryEmail,
  recoveryEmailVerifiedAt,
  mfa,
}: {
  email?: string | null;
  recoveryEmail?: string | null;
  recoveryEmailVerifiedAt?: string | null;
  mfa: { enrolled: boolean; factorId: string | null; recoveryCodesRemaining: number };
}) {
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Privacy & Security</h2>
        <p className="mt-0.5 text-xs text-muted">
          Manage your password, sessions, and account recovery.
        </p>
      </div>

      <div className="space-y-3">
        {/* Password */}
        <SecurityCard
          icon={<KeyIcon />}
          title="Change password"
          description="Update your password securely. A verification link will be sent to your current email address before the new password takes effect."
          action={
            !passwordOpen ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setPasswordOpen(true)}
              >
                Change password
                <ArrowIcon />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPasswordOpen(false)}
              >
                Cancel
              </Button>
            )
          }
        >
          {passwordOpen ? (
            <div className="border-t border-edge-soft px-4 py-4 sm:px-5">
              <ChangePasswordForm email={email} />
            </div>
          ) : null}
        </SecurityCard>

        {/* Two-factor authentication (MFA) */}
        <MfaSecurityCard
          enrolled={mfa.enrolled}
          factorId={mfa.factorId}
          recoveryCodesRemaining={mfa.recoveryCodesRemaining}
        />

        {/* Sessions */}
        <SecurityCard
          icon={<DevicesIcon />}
          title="Active sessions"
          description="Sign out of all other devices. This device stays signed in."
          action={<SignOutOtherSessionsButton />}
        />

        {/* Recovery email */}
        <SecurityCard
          icon={<MailIcon />}
          title="Recovery email"
          description="Connect a recovery email to help recover your account if access to your primary email is lost."
          action={
            !recoveryOpen ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setRecoveryOpen(true)}
              >
                Add recovery email
                <ArrowIcon />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRecoveryOpen(false)}
              >
                Close
              </Button>
            )
          }
        >
          {recoveryOpen ? (
            <div className="border-t border-edge-soft px-4 py-4 sm:px-5">
              <RecoveryEmailForm
                primaryEmail={email}
                verifiedEmail={recoveryEmail}
                verifiedAt={recoveryEmailVerifiedAt}
                onClose={() => setRecoveryOpen(false)}
              />
            </div>
          ) : (
            <div className="border-t border-edge-soft px-4 py-4 sm:px-5">
              <RecoveryEmailNotConfigured />
            </div>
          )}
        </SecurityCard>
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
