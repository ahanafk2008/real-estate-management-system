import type { BmrRow } from "@/lib/repositories/bmr.repository";

/**
 * A legacy BMR exists before its installment schedule was reconstructed. Until
 * an admin promotes it (after entering at least one installment), terms are
 * NULL and every payment allocation is blocked by the database. The UI must
 * say the schedule is pending — never render a bogus "0 installments of ৳0".
 */
export function hasPendingSchedule(
  bmr: Pick<BmrRow, "schedule_source" | "installment_count" | "installment_amount">
): boolean {
  return (
    bmr.schedule_source === "LEGACY_PENDING" ||
    bmr.installment_count == null ||
    bmr.installment_amount == null
  );
}

/** Short, non-localized label used on otherwise English BMR detail surfaces. */
export const PENDING_SCHEDULE_LABEL = "Schedule pending";
