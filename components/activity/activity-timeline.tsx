import Link from "next/link";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/layout/icons";
import { cn, formatDayGroup, formatTimeOfDay } from "@/utils/format";
import { groupActivityByDay, entityLabel, type ActivityEntry } from "@/lib/activity-display";

/**
 * Activity timeline (Batch 4U).
 *
 * Server component: entries arrive fully shaped from lib/activity-display
 * (human labels, human actor names, pre-formatted change pairs) — no raw
 * database JSON ever reaches this markup. Used by the "Activity" section on
 * the customer / BMR / plot / payment / land-registration detail pages and by
 * the ADMIN company feed (/activity), so one action reads identically on both.
 */

const TONE_STYLES: Record<ActivityEntry["tone"], string> = {
  success: "bg-success-soft text-success",
  info: "bg-info-soft text-info",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  neutral: "bg-surface-muted text-muted",
};

/** The icon that best represents the record an event is about. */
function iconFor(entry: ActivityEntry): React.ComponentProps<typeof Icon>["name"] {
  switch (entry.entityType) {
    case "customers":
    case "nominees":
    case "customer_phone_numbers":
      return "users";
    case "bmr_accounts":
      return "doc";
    case "properties":
      return "map";
    case "payments":
      return "money";
    case "refunds":
      return "refund";
    case "installments":
      return "installments";
    case "development_charges":
    case "registration_charges":
      return "charges";
    case "land_registrations":
      return "land";
    case "projects":
      return "building";
    case "bmr_documents":
    case "customer_documents":
      return "doc";
    case "ownership_history":
      return "transfer";
    default:
      return "clock";
  }
}

function hrefFor(entry: ActivityEntry): string | null {
  const { links } = entry;
  if (entry.entityType === "bmr_accounts" && links.bmrId) return `/bmrs/${links.bmrId}`;
  if (entry.entityType === "customers" && links.customerId) return `/customers/${links.customerId}`;
  if (entry.entityType === "properties" && links.propertyId) return `/properties/${links.propertyId}`;
  if (entry.entityType === "payments" && links.paymentId) return `/financial/payments/${links.paymentId}`;
  if (entry.entityType === "land_registrations" && links.bmrId) return `/land-registration/${links.bmrId}`;
  return null;
}

export function ActivityTimeline({
  entries,
  title = "Activity",
  description,
  emptyLabel = "Nothing recorded yet.",
}: {
  entries: ActivityEntry[];
  title?: string;
  description?: string;
  emptyLabel?: string;
}) {
  const groups = groupActivityByDay(entries);

  return (
    <Card>
      <CardHeader title={title} description={description} />
      {groups.length === 0 ? (
        <div className="px-4 py-6 sm:px-5">
          <p className="text-sm text-muted">{emptyLabel}</p>
        </div>
      ) : (
        <div className="divide-y divide-edge-soft">
          {groups.map((group) => (
            <section key={group.key}>
              <p className="px-4 pb-1 pt-3 font-mono text-[10.5px] uppercase tracking-[1.2px] text-subtle sm:px-5">
                {group.label}
              </p>
              <ul className="divide-y divide-edge-soft">
                {group.entries.map((entry) => (
                  <ActivityRow key={entry.id} entry={entry} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}

function ActivityRow({ entry }: { entry: ActivityEntry }) {
  const href = hrefFor(entry);
  return (
    <li className="flex gap-3 px-4 py-3 sm:px-5">
      <span
        className={cn(
          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
          TONE_STYLES[entry.tone]
        )}
      >
        <Icon name={iconFor(entry)} className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="text-[13.5px] leading-snug text-foreground">
            <span className="font-medium">{entry.actorName}</span>
            <span className="text-muted"> · {entry.actionLabel}</span>
          </p>
          <time className="font-mono text-[11px] text-subtle">{formatTimeOfDay(entry.createdAt)}</time>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {href ? (
            <Link href={href} className="text-[12.5px] font-medium text-foreground hover:underline">
              {entry.entityLabel}
            </Link>
          ) : (
            <span className="text-[12.5px] font-medium text-muted">{entry.entityLabel}</span>
          )}
          <span className="rounded-[4px] bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
            {entityLabel(entry.entityType)}
          </span>
        </div>
        {entry.summary ? <p className="mt-1 text-[12.5px] leading-snug text-muted">{entry.summary}</p> : null}
        {entry.changed.length > 0 ? <ChangedDetails changed={entry.changed} /> : null}
      </div>
    </li>
  );
}

function ChangedDetails({ changed }: { changed: ActivityEntry["changed"] }) {
  return (
    <div className="mt-1.5 max-w-md rounded-[6px] border border-edge-soft bg-surface-muted px-2.5 py-2">
      <p className="font-mono text-[10px] uppercase tracking-[1px] text-subtle">Changed</p>
      <ul className="mt-1 space-y-0.5">
        {changed.map((c) => (
          <li key={c.key} className="text-[12px] leading-snug text-muted">
            <span className="text-foreground">{c.label}</span>
            {": "}
            {c.old != null ? (
              <>
                <span className="line-through">{c.old}</span>
                <span className="mx-1 text-subtle">→</span>
              </>
            ) : null}
            <span className="font-medium text-foreground">{c.new ?? "—"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

