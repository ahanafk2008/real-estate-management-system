import type { Target } from "@/app/(app)/financial/payments/types";
import type { BmrRow, BmrPropertyRow } from "@/lib/repositories/bmr.repository";
import type { LedgerRow } from "@/lib/repositories/ledger.repository";
import type { PropertyRow } from "@/lib/repositories/property.repository";

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Builds the BOOKING rows shown by the record/edit payment forms.
 *
 * Legacy BMRs keep one target per linked plot. Account-level BMRs (00088) have
 * one authoritative amount on the BMR and optional NULL plot allocations. The
 * record form gets exactly one "Booking money (account)" target anchored to an
 * active plot association; the edit form gets one row per plot already used by
 * the payment being edited. The anchor is only the allocation carrier; the
 * amount and the aggregate cap stay at account level.
 *
 * `currentByLink` is supplied by the edit form so the payment being edited is
 * added back to the available balance instead of appearing as already paid.
 * The spare account balance is distributed across those rows so their
 * `available` values never add up to more than the account balance.
 */
export function buildBookingTargets({
  bmr,
  ledger,
  links,
  propertyMap,
  currentByLink,
}: {
  bmr: Pick<BmrRow, "booking_money_amount">;
  ledger: Pick<LedgerRow, "booking_money_paid">;
  links: BmrPropertyRow[];
  propertyMap: Map<string, PropertyRow>;
  currentByLink?: Map<string, number>;
}): Target[] {
  const current = currentByLink ?? new Map<string, number>();
  const currentTotal = [...current.values()].reduce((sum, amount) => sum + amount, 0);
  const plotLabel = (link: BmrPropertyRow) =>
    propertyMap.get(link.property_id)?.plot_number ?? "—";

  if (bmr.booking_money_amount !== null) {
    const accountAvailable = round2(
      bmr.booking_money_amount - ledger.booking_money_paid + currentTotal
    );
    if (accountAvailable <= 0) return [];

    const existing = links.filter((link) => (current.get(link.id) ?? 0) > 0);
    const candidates =
      existing.length > 0
        ? existing
        : [
            links.find((link) => link.status === "ACTIVE" && link.booking_money_amount === null) ??
              links.find(
                (link) =>
                  link.status === "ACTIVE" &&
                  (link.booking_money_amount ?? 0) > link.booking_money_received
              ) ??
              links.find((link) => link.status === "ACTIVE") ??
              links[0],
          ].filter((link): link is BmrPropertyRow => link !== undefined);

    // The current payment's own rows are already included in accountAvailable;
    // only the remaining account balance is spare.
    let spare = round2(Math.max(0, accountAvailable - currentTotal));
    const rows = candidates.map((link) => {
      const base = round2(current.get(link.id) ?? 0);
      const capacity =
        link.booking_money_amount === null
          ? Number.POSITIVE_INFINITY
          : Math.max(
              0,
              round2(
                link.booking_money_amount - link.booking_money_received + base
              )
            );
      const topUp = Math.min(spare, Math.max(0, capacity - base));
      spare = round2(spare - topUp);
      return { link, available: round2(base + topUp) };
    });

    return rows.flatMap(({ link, available }) => {
      if (available <= 0) return [];
      return [
        {
          key: `booking:${link.id}`,
          type: "BOOKING" as const,
          targetId: link.id,
          bmrPropertyId: link.id,
          label:
            existing.length > 0
              ? `Booking money (account) — Plot ${plotLabel(link)}`
              : `Booking money (account) — via Plot ${plotLabel(link)}`,
          available,
          fixed: false,
        },
      ];
    });
  }

  return links.flatMap((link) => {
    if (link.booking_money_amount === null) return [];
    const available = round2(
      link.booking_money_amount - link.booking_money_received + (current.get(link.id) ?? 0)
    );
    if (available <= 0) return [];
    return [
      {
        key: `booking:${link.id}`,
        type: "BOOKING" as const,
        targetId: link.id,
        bmrPropertyId: link.id,
        label: `Booking money — Plot ${plotLabel(link)}`,
        available,
        fixed: false,
      },
    ];
  });
}
