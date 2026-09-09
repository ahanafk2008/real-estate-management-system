"use client";

import { useState } from "react";
import { cn } from "@/utils/format";
import { Icon } from "@/components/layout/icons";
import { Spinner } from "@/components/ui/feedback";

/**
 * Toggle rows for the existing notification taxonomy (NOTIFICATION_TYPES,
 * passed from the server-guarded page). Updates are optimistic with rollback;
 * persistence and authorization are enforced by the server action + RLS.
 *
 * Icon names resolve against the shared set in components/layout/icons.tsx,
 * matching the icon language used across Settings and the rest of the app.
 */
const LABELS: Record<string, { label: string; description: string; icon: string }> = {
  INSTALLMENT_DUE_SOON: {
    label: "Installment due soon",
    description: "An installment is approaching its due date.",
    icon: "installments",
  },
  INSTALLMENT_DUE_TOMORROW: {
    label: "Installment due tomorrow",
    description: "An installment falls due the next day.",
    icon: "clock",
  },
  INSTALLMENT_OVERDUE: {
    label: "Overdue installments",
    description: "An installment has passed its due date.",
    icon: "charges",
  },
  REGISTRATION_DEADLINE_APPROACHING: {
    label: "Registration deadline approaching",
    description: "A land registration deadline is approaching.",
    icon: "land",
  },
  BMR_STATUS_CHANGED: {
    label: "BMR status changes",
    description: "A building-materials record changes status.",
    icon: "building",
  },
  PAYMENT_RECEIVED: {
    label: "Payments received",
    description: "A payment is recorded against your ledger.",
    icon: "money",
  },
  REFUND_STATUS_CHANGED: {
    label: "Refund status changes",
    description: "A refund request changes status.",
    icon: "refund",
  },
  DOCUMENT_DEADLINE: {
    label: "Document deadlines",
    description: "A document deadline is approaching.",
    icon: "doc",
  },
};

const FALLBACK_COPY = { label: "", description: "", icon: "bell" };

export function NotificationPreferencesForm({
  preferences,
}: {
  preferences: { type: string; enabled: boolean }[];
}) {
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(preferences.map((p) => [p.type, p.enabled]))
  );
  const [pendingType, setPendingType] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(type: string) {
    const previous = enabled[type];
    const next = !previous;
    if (pendingType) return;
    setEnabled((prev) => ({ ...prev, [type]: next }));
    setPendingType(type);
    setError(null);
    const { updateNotificationPreferenceAction } = await import("@/app/actions/notification");
    const result = await updateNotificationPreferenceAction({ type, enabled: next });
    if (!result.ok) {
      setEnabled((prev) => ({ ...prev, [type]: previous }));
      setError("Could not save your preference. Please try again.");
    }
    setPendingType(null);
  }

  const saving = pendingType !== null;

  return (
    <div>
      <ul className="divide-y divide-edge">
        {preferences.map(({ type }) => {
          const copy = LABELS[type] ?? { ...FALLBACK_COPY, label: type };
          const on = enabled[type];
          const pending = pendingType === type;
          return (
            <li key={type}>
              {/*
               * Whole-row label: clicking anywhere toggles. The real checkbox
               * is visually hidden (sr-only) but keeps the accessible name,
               * keyboard focus, and checked/disabled semantics; the switch
               * chrome is a styled sibling driven by the peer state.
               */}
              <label
                className={cn(
                  "group flex cursor-pointer items-center gap-3 px-4 py-3.5 text-sm transition-colors hover:bg-surface-muted focus-within:bg-surface-muted sm:px-5",
                  saving && "cursor-wait opacity-60"
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-md border transition-colors group-hover:border-edge-strong",
                    on
                      ? "border-edge bg-surface text-muted group-hover:text-foreground"
                      : "border-edge-soft bg-surface-muted text-subtle group-hover:text-muted"
                  )}
                >
                  <Icon name={copy.icon} className="h-4 w-4" />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-foreground">{copy.label}</span>
                  {copy.description ? (
                    <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                      {copy.description}
                    </span>
                  ) : null}
                </span>

                <span className="flex shrink-0 items-center gap-2.5">
                  {pending ? (
                    <Spinner className="h-3.5 w-3.5" />
                  ) : (
                    <span
                      aria-hidden
                      className={cn(
                        "w-6 text-right font-mono text-[10.5px] tracking-wide",
                        on ? "text-muted" : "text-subtle"
                      )}
                    >
                      {on ? "On" : "Off"}
                    </span>
                  )}
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={saving}
                    onChange={() => void toggle(type)}
                    className="peer sr-only"
                    aria-label={copy.label}
                  />
                  <span
                    aria-hidden
                    className={cn(
                      "flex h-5 w-9 shrink-0 items-center rounded-full border px-[2px] transition-colors duration-150",
                      on
                        ? "justify-end border-accent bg-accent"
                        : "justify-start border-edge-strong bg-surface-muted",
                      "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
                    )}
                  >
                    <span
                      className={cn(
                        "h-3.5 w-3.5 rounded-full transition-colors duration-150",
                        on ? "bg-accent-foreground" : "bg-subtle"
                      )}
                    />
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p
          role="alert"
          className="flex items-start gap-2 border-t border-edge-soft px-4 py-3 text-xs leading-relaxed text-danger sm:px-5"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="mt-px h-3.5 w-3.5 shrink-0"
            aria-hidden
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v3.75m9.303 3.376c.866 1.5-.217 3.374-1.948 3.374H4.644c-1.73 0-2.813-1.874-1.948-3.374L10.05 3.378c.866-1.5 3.032-1.5 3.898 0l7.355 12.748zM12 15.75h.007v.008H12v-.008z"
            />
          </svg>
          {error}
        </p>
      ) : null}
    </div>
  );
}
