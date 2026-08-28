"use client";

import { useActionState, useCallback, useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  requestPasswordChangeAction,
  resendPasswordVerificationAction,
  signOutOtherSessionsAction,
  requestRecoveryEmailAction,
  resendRecoveryEmailAction,
} from "@/app/actions/account";
import type { ActionResult } from "@/lib/server/errors";
import { cn, maskEmail } from "@/utils/format";

/** How long the resend option stays disabled after each verification email. */
const RESEND_COOLDOWN_SECONDS = 60;

interface PasswordFieldProps {
  id: string;
  label: string;
  autoComplete: "current-password" | "new-password";
  value: string;
  onChange: (v: string) => void;
  minLength?: number;
  hint?: string;
  error?: string | null;
  disabled?: boolean;
}

function PasswordField({
  id,
  label,
  autoComplete,
  value,
  onChange,
  minLength,
  hint,
  error,
  disabled,
}: PasswordFieldProps) {
  return (
    <div>
      <label htmlFor={id} className="block font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
        {label}
      </label>
      <input
        id={id}
        name={id}
        type="password"
        autoComplete={autoComplete}
        minLength={minLength}
        required
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={cn(
          "mt-1 w-full rounded-md border bg-surface px-3 py-2 text-sm text-foreground transition-colors",
          "placeholder:text-subtle focus:outline-none focus:ring-2 focus:ring-focus disabled:cursor-not-allowed disabled:opacity-60",
          error ? "border-danger focus:border-danger" : "border-edge-strong focus:border-muted"
        )}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-[11px] text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-[11px] text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

function Alert({ tone, children }: { tone: "success" | "danger" | "info"; children: React.ReactNode }) {
  const tones = {
    success: "border-success/30 bg-success-soft text-success",
    danger: "border-danger/30 bg-danger-soft text-danger",
    info: "border-edge bg-surface-muted text-muted",
  } as const;
  return (
    <div role="alert" aria-live="polite" className={cn("rounded-md border px-3 py-2 text-sm", tones[tone])}>
      {children}
    </div>
  );
}

const PRIMARY_BUTTON =
  "rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-60";
const SECONDARY_BUTTON =
  "rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-60";

/** Friendly copy for the pwr=<status> flag written by /auth/password-verify. */
const PWR_MESSAGES: Record<string, string> = {
  invalid: "That verification link is invalid or has expired. Please request a new one.",
  expired: "That verification link has expired. Please request a new verification email.",
  used: "That verification link has already been used.",
  failed:
    "We couldn't complete your password change. Please try again or request a new verification email.",
  weak: "The requested new password was rejected. Please choose a different password and submit the change-password form again.",
};

/**
 * Account Settings → Privacy & Security → Change Password.
 *
 * Phases:
 *   1. FORM   — current / new / confirm passwords; client validation first;
 *               server verifies the current password then emails a single-use
 *               verification link (email-link flow; there is NO OTP anywhere).
 *   2. SENT   — confirmation panel with a masked destination address and a
 *               rate-limited resend option.
 *   3. RESULT — back here via redirects from /auth/password-verify:
 *               ?pwr=ok renders the success state; other values render an
 *               explanatory banner above the untouched form.
 *
 * The `pwr` query parameter is display-only; it never grants authorization.
 */
export function ChangePasswordForm({ email }: { email?: string | null }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pwr = searchParams.get("pwr");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [resending, setResending] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  /** Remaining resend-cooldown seconds; purely derived via its own interval. */
  const [secondsLeft, setSecondsLeft] = useState(0);

  // Self-decrementing countdown; setState happens only inside the interval
  // callback (an external-system update, allowed by the purity rules).
  useEffect(() => {
    if (secondsLeft <= 0) return;
    const id = window.setInterval(
      () => setSecondsLeft((s) => Math.max(0, s - 1)),
      1000,
    );
    return () => window.clearInterval(id);
  }, [secondsLeft]);

  /**
   * Server-action adapter: after a successful request completes, wipe every
   * password input immediately so no plaintext lingers anywhere, and arm the
   * resend cooldown. Runs inside the submit transition (event context), never
   * during render.
   */
  const submitChangeRequest = useCallback(
    async (
      prevState: ActionResult<{ sentToEmail: string }> | null,
      formData: FormData
    ): Promise<ActionResult<{ sentToEmail: string }> | null> => {
      const result = await requestPasswordChangeAction(prevState, formData);
      if (result.ok) {
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
        setFieldErrors({});
        setResendError(null);
        setSecondsLeft(RESEND_COOLDOWN_SECONDS);
      }
      return result;
    },
    []
  );

  const handleResend = useCallback(async () => {
    setResending(true);
    setResendError(null);
    const result = await resendPasswordVerificationAction();
    if (result.ok) {
      setResendError(null);
      setSecondsLeft(RESEND_COOLDOWN_SECONDS);
    } else {
      setResendError(result.error.message);
    }
    setResending(false);
  }, []);

  const [state, formAction, pending] = useActionState<
    ActionResult<{ sentToEmail: string }> | null,
    FormData
  >(submitChangeRequest, null);

  const showConfirmation = !!state?.ok;

  const validateAndSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    const errors: Record<string, string> = {};
    if (!currentPassword) errors.current = "Current password is required.";
    if (!newPassword) {
      errors.new = "New password is required.";
    } else if (newPassword.length < 8) {
      errors.new = "New password must be at least 8 characters.";
    }
    if (!confirmPassword) {
      errors.confirm = "Please confirm your new password.";
    } else if (newPassword !== confirmPassword) {
      errors.confirm = "Passwords do not match.";
    }
    if (Object.keys(errors).length > 0) {
      event.preventDefault();
      setFieldErrors(errors);
    }
  };

  /* ------------------------------------------------------------------ */
  /*  Result state: verified successfully through the emailed link       */
  /* ------------------------------------------------------------------ */
  if (pwr === "ok") {
    return (
      <div className="space-y-3">
        <div role="status" aria-live="polite" className="space-y-1 rounded-md border border-success/30 bg-success-soft px-3 py-2.5">
          <h4 className="font-serif text-[15px] text-success">Password updated</h4>
          <p className="text-xs text-muted">
            Your password has been successfully changed. Use it the next time you sign in.
          </p>
        </div>
        <button type="button" onClick={() => router.replace("/account?section=security")} className={PRIMARY_BUTTON}>
          Back to Privacy &amp; Security
        </button>
      </div>
    );
  }

  const linkBannerMessage = pwr ? PWR_MESSAGES[pwr] ?? PWR_MESSAGES.invalid : null;
  const canOfferNewLink =
    !showConfirmation && !!linkBannerMessage && pwr !== "weak" && pwr !== "failed";

  /* ------------------------------------------------------------------ */
  /*  Confirmation state: verification email is out                     */
  /* ------------------------------------------------------------------ */
  if (showConfirmation) {
    const masked = maskEmail(state?.ok ? state.data.sentToEmail : email);
    const resendDisabled = resending || secondsLeft > 0 || !!linkBannerMessage;
    return (
      <div className="page-enter space-y-3" aria-live="polite">
        <Alert tone="success">
          Check your email — we&apos;ve sent a password-change verification link to{" "}
          <span className="font-mono">{masked}</span>.
        </Alert>
        <p className="text-xs text-muted">
          Click &quot;Verify Password Change&quot; in that email to complete the process. The link expires after a short period and can only be used once.
        </p>
        {!linkBannerMessage ? (
          <>
            {resendError ? <Alert tone="danger">{resendError}</Alert> : null}
            <button
              type="button"
              onClick={handleResend}
              disabled={resendDisabled}
              className={SECONDARY_BUTTON}
              aria-label={
                secondsLeft > 0
                  ? `Resend available in ${secondsLeft} seconds`
                  : "Resend verification email"
              }
            >
              {resending
                ? "Resending…"
                : secondsLeft > 0
                  ? `Resend verification email (${secondsLeft}s)`
                  : "Resend verification email"}
            </button>
          </>
        ) : null}
      </div>
    );
  }

  /* ------------------------------------------------------------------ */
  /*  Form state                                                        */
  /* ------------------------------------------------------------------ */
  return (
    <div className="space-y-3">
      {linkBannerMessage ? (
        <div className="space-y-2">
          <Alert tone="danger">{linkBannerMessage}</Alert>
          {canOfferNewLink ? (
            <button
              type="button"
              onClick={handleResend}
              disabled={resending || secondsLeft > 0}
              className={SECONDARY_BUTTON}
            >
              {resending
                ? "Resending…"
                : secondsLeft > 0
                  ? `Request a new verification email (${secondsLeft}s)`
                  : "Request a new verification email"}
            </button>
          ) : null}
        </div>
      ) : null}

      <p className="text-xs text-muted">
        Update your password securely. A verification link will be sent to your current email
        address before the new password takes effect.
      </p>

      <form action={formAction} onSubmit={validateAndSubmit} noValidate className="space-y-3">
        <PasswordField
          id="currentPassword"
          label="Current password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(v) => {
            setCurrentPassword(v);
            if (fieldErrors.current) setFieldErrors((e) => ({ ...e, current: "" }));
          }}
          disabled={pending}
          error={fieldErrors.current || null}
        />
        <PasswordField
          id="newPassword"
          label="New password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(v) => {
            setNewPassword(v);
            if (fieldErrors.new) setFieldErrors((e) => ({ ...e, new: "" }));
          }}
          minLength={8}
          disabled={pending}
          hint="At least 8 characters."
          error={fieldErrors.new || null}
        />
        <PasswordField
          id="confirmPassword"
          label="Confirm new password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(v) => {
            setConfirmPassword(v);
            if (fieldErrors.confirm) setFieldErrors((e) => ({ ...e, confirm: "" }));
          }}
          minLength={8}
          disabled={pending}
          error={fieldErrors.confirm || null}
        />

        {state && !state.ok ? <Alert tone="danger">{state.error.message}</Alert> : null}

        <button type="submit" disabled={pending} aria-busy={pending} className={PRIMARY_BUTTON}>
          {pending ? "Changing Password…" : "Change Password"}
        </button>
      </form>
    </div>
  );
}

export function SignOutOtherSessionsButton() {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionResult<{ signedOut: boolean }> | null>(null);

  function onClick() {
    if (!confirm("Sign out all other devices? You will stay signed in here.")) return;
    startTransition(async () => {
      const r = await signOutOtherSessionsAction();
      setResult(r);
    });
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className="rounded-md border border-edge-strong bg-surface px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Signing out…" : "Sign out other devices"}
      </button>
      {result && !result.ok ? <Alert tone="danger">{result.error.message}</Alert> : null}
      {result && result.ok ? (
        <Alert tone="success">All other active sessions have been signed out.</Alert>
      ) : null}
    </div>
  );
}

/** Friendly copy for the rev=<status> flag written by /auth/recovery-email-verify. */
const REV_MESSAGES: Record<string, string> = {
  invalid: "That verification link is invalid or has expired. Please request a new one.",
  used: "That verification link has already been used.",
  expired: "That verification link has expired. Please request a new verification email.",
  failed: "We couldn't complete the recovery email verification. Please try again.",
};

/**
 * Account Settings → Privacy & Security → Recovery Email.
 *
 * Phases:
 *   1. UNCONFIGURED — no verified recovery email; "Connect recovery email" expands the form.
 *   2. FORM       — email input + validation; submits to requestRecoveryEmailAction.
 *   3. SENT       — confirmation panel with masked address and rate-limited resend.
 *   4. VERIFIED   — shows masked verified email + "Change recovery email" button.
 *   5. CHANGE     — same as FORM but keeps current verified email until new one verifies.
 *   6. RESULT     — back here via redirects from /auth/recovery-email-verify:
 *                   ?rev=ok renders the verified state; other values render a banner.
 *
 * The `rev` query parameter is display-only; it never grants authorization.
 */
export function RecoveryEmailForm({
  primaryEmail,
  verifiedEmail,
  verifiedAt,
  onClose,
}: {
  primaryEmail?: string | null;
  verifiedEmail?: string | null;
  verifiedAt?: string | null;
  onClose?: () => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rev = searchParams.get("rev");

  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [resending, setResending] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [isChanging, setIsChanging] = useState(false);

  // Self-decrementing countdown for resend cooldown.
  useEffect(() => {
    if (secondsLeft <= 0) return;
    const id = window.setInterval(
      () => setSecondsLeft((s) => Math.max(0, s - 1)),
      1000,
    );
    return () => window.clearInterval(id);
  }, [secondsLeft]);

  const submitChangeRequest = useCallback(
    async (
      prevState: ActionResult<{ sentToEmail: string }> | null,
      formData: FormData
    ): Promise<ActionResult<{ sentToEmail: string }> | null> => {
      const result = await requestRecoveryEmailAction(prevState, formData);
      if (result.ok) {
        setRecoveryEmail("");
        setFieldErrors({});
        setResendError(null);
        setSecondsLeft(RESEND_COOLDOWN_SECONDS);
        setIsChanging(false);
      }
      return result;
    },
    []
  );

  const handleResend = useCallback(async () => {
    setResending(true);
    setResendError(null);
    const result = await resendRecoveryEmailAction();
    if (result.ok) {
      setResendError(null);
      setSecondsLeft(RESEND_COOLDOWN_SECONDS);
    } else {
      setResendError(result.error.message);
    }
    setResending(false);
  }, []);

  const [state, formAction, pending] = useActionState<
    ActionResult<{ sentToEmail: string }> | null,
    FormData
  >(submitChangeRequest, null);

  const showConfirmation = !!state?.ok;

  const validateAndSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    const errors: Record<string, string> = {};
    const trimmed = recoveryEmail.trim();
    if (!trimmed) {
      errors.recoveryEmail = "Recovery email is required.";
    } else if (trimmed.length > 254) {
      errors.recoveryEmail = "Recovery email must be at most 254 characters.";
    } else if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(trimmed)) {
      errors.recoveryEmail = "Please enter a valid email address.";
    } else if (primaryEmail && trimmed.toLowerCase() === primaryEmail.toLowerCase()) {
      errors.recoveryEmail = "Recovery email must be different from your primary email address.";
    }
    if (Object.keys(errors).length > 0) {
      event.preventDefault();
      setFieldErrors(errors);
    }
  };

  /* ------------------------------------------------------------------ */
  /*  Result state: verified successfully through the emailed link       */
  /* ------------------------------------------------------------------ */
  if (rev === "ok") {
    return (
      <div className="space-y-3">
        <div role="status" aria-live="polite" className="space-y-1 rounded-md border border-success/30 bg-success-soft px-3 py-2.5">
          <h4 className="font-serif text-[15px] text-success">Recovery email verified</h4>
          <p className="text-xs text-muted">
            Your recovery email has been successfully connected.
          </p>
        </div>
        <button type="button" onClick={() => router.replace("/account?section=security")} className={PRIMARY_BUTTON}>
          Back to Privacy & Security
        </button>
      </div>
    );
  }

  const linkBannerMessage = rev ? REV_MESSAGES[rev] ?? REV_MESSAGES.invalid : null;
  const canOfferNewLink =
    !showConfirmation && !!linkBannerMessage;

  /* ------------------------------------------------------------------ */
  /*  Verified state: recovery email is configured and verified          */
  /* ------------------------------------------------------------------ */
  if (verifiedEmail && !showConfirmation && !isChanging) {
    const masked = maskEmail(verifiedEmail);
    return (
      <div className="space-y-3">
        <dl className="grid grid-cols-1 gap-y-0.5 sm:grid-cols-2 sm:gap-x-8">
          <div className="flex items-baseline justify-between gap-3 border-t border-edge py-2.5 first:border-t-0 first:pt-0 sm:flex-col sm:items-start sm:justify-start sm:gap-0 sm:border-t-0 sm:py-2.5">
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">Recovery email</dt>
            <dd className="text-sm text-foreground">
              <span className="font-mono">{masked}</span>
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 border-t border-edge py-2.5 first:border-t-0 first:pt-0 sm:flex-col sm:items-start sm:justify-start sm:gap-0 sm:border-t-0 sm:py-2.5">
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">Verified</dt>
            <dd className="text-sm text-foreground">
              <span className="inline-flex items-center rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
                {verifiedAt ? new Date(verifiedAt).toLocaleDateString() : "Yes"}
              </span>
            </dd>
          </div>
        </dl>
        <button
          type="button"
          onClick={() => setIsChanging(true)}
          className={SECONDARY_BUTTON}
        >
          Change recovery email
        </button>
      </div>
    );
  }

  /* ------------------------------------------------------------------ */
  /*  Confirmation state: verification email is out                     */
  /* ------------------------------------------------------------------ */
  if (showConfirmation) {
    const masked = maskEmail(state?.ok ? state.data.sentToEmail : recoveryEmail);
    const resendDisabled = resending || secondsLeft > 0 || !!linkBannerMessage;
    return (
      <div className="page-enter space-y-3" aria-live="polite">
        <Alert tone="success">
          Check your email — we&apos;ve sent a verification link to{" "}
          <span className="font-mono">{masked}</span>.
        </Alert>
        <p className="text-xs text-muted">
          Click &quot;Verify recovery email&quot; in that email to complete the process. The link expires after 30 minutes and can only be used once.
        </p>
        {!linkBannerMessage ? (
          <>
            {resendError ? <Alert tone="danger">{resendError}</Alert> : null}
            <button
              type="button"
              onClick={handleResend}
              disabled={resendDisabled}
              className={SECONDARY_BUTTON}
              aria-label={
                secondsLeft > 0
                  ? `Resend available in ${secondsLeft} seconds`
                  : "Resend verification email"
              }
            >
              {resending
                ? "Resending…"
                : secondsLeft > 0
                  ? `Resend verification email (${secondsLeft}s)`
                  : "Resend verification email"}
            </button>
          </>
        ) : null}
        <button
          type="button"
          onClick={() => {
            setRecoveryEmail("");
            setFieldErrors({});
            setResendError(null);
            setSecondsLeft(0);
            setIsChanging(false);
            onClose?.();
          }}
          className={SECONDARY_BUTTON}
        >
          Cancel
        </button>
      </div>
    );
  }

  /* ------------------------------------------------------------------ */
  /*  Form state (initial or change)                                    */
  /* ------------------------------------------------------------------ */
  return (
    <div className="space-y-3">
      {linkBannerMessage ? (
        <div className="space-y-2">
          <Alert tone="danger">{linkBannerMessage}</Alert>
          {canOfferNewLink ? (
            <button
              type="button"
              onClick={handleResend}
              disabled={resending || secondsLeft > 0}
              className={SECONDARY_BUTTON}
            >
              {resending
                ? "Resending…"
                : secondsLeft > 0
                  ? `Request a new verification email (${secondsLeft}s)`
                  : "Request a new verification email"}
            </button>
          ) : null}
        </div>
      ) : null}

      <p className="text-xs text-muted">
        {isChanging
          ? "Enter a new recovery email. Your current verified recovery email will remain active until the new one is verified."
          : "Add a recovery email to help regain access if you lose access to your primary email."}
      </p>

      <form action={formAction} onSubmit={validateAndSubmit} noValidate className="space-y-3">
        <div>
          <label htmlFor="recoveryEmail" className="block font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
            Recovery email
          </label>
          <input
            id="recoveryEmail"
            name="recoveryEmail"
            type="email"
            autoComplete="email"
            required
            disabled={pending}
            value={recoveryEmail}
            onChange={(e) => {
              setRecoveryEmail(e.target.value);
              if (fieldErrors.recoveryEmail) setFieldErrors((e) => ({ ...e, recoveryEmail: "" }));
            }}
            aria-invalid={fieldErrors.recoveryEmail ? true : undefined}
            className={cn(
              "mt-1 w-full rounded-md border bg-surface px-3 py-2 text-sm text-foreground transition-colors",
              "placeholder:text-subtle focus:outline-none focus:ring-2 focus:ring-focus disabled:cursor-not-allowed disabled:opacity-60",
              fieldErrors.recoveryEmail
                ? "border-danger focus:border-danger"
                : "border-edge-strong focus:border-muted"
            )}
            placeholder="you@example.com"
          />
          {fieldErrors.recoveryEmail ? (
            <p id="recoveryEmail-error" role="alert" className="mt-1 text-[11px] text-danger">
              {fieldErrors.recoveryEmail}
            </p>
          ) : null}
        </div>

        {state && !state.ok ? <Alert tone="danger">{state.error.message}</Alert> : null}

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={() => {
            setRecoveryEmail("");
            setFieldErrors({});
            setIsChanging(false);
            onClose?.();
          }} disabled={pending} className={SECONDARY_BUTTON}>
            Cancel
          </button>
          <button type="submit" disabled={pending} aria-busy={pending} className={PRIMARY_BUTTON}>
            {pending ? "Sending…" : "Send verification email"}
          </button>
        </div>
      </form>
    </div>
  );
}
