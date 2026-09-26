import { ValidationError } from "@/lib/server/errors";
import { isPositiveAmount } from "@/lib/payments/amount";
import type { AllocationType, PaymentMethod } from "@/lib/supabase/types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireString(value: unknown, field: string, maxLength = 500): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${field} is required.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${field} must be at most ${maxLength} characters.`);
  }
  return trimmed;
}

export function requireOptionalString(value: unknown, maxLength = 500): string | null {
  if (value === null || value === undefined || value === "") return null;
  return requireString(value, "Value", maxLength);
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function requireDate(value: unknown, field: string): string {
  if (!isIsoDate(value)) {
    throw new ValidationError(`${field} must be a valid date (YYYY-MM-DD).`);
  }
  return value;
}

/**
 * Server-side name of the shared positive-amount rule. The implementation
 * lives in `lib/payments/amount` so the Record Payment wizard's Payment
 * information step validates against this exact rule (D-5) instead of a
 * parallel client copy that could drift.
 */
export function isAmount(value: unknown): value is string {
  return isPositiveAmount(value);
}

export function requireAmount(value: unknown, field: string): string {
  if (!isAmount(value)) {
    throw new ValidationError(`${field} must be a positive amount (up to 2 decimals).`);
  }
  return value.trim();
}

export function isOneOf<T extends string>(allowed: readonly T[]) {
  return (value: unknown): value is T => typeof value === "string" && (allowed as readonly string[]).includes(value);
}

export function requireOneOf<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
  if (!isOneOf(allowed)(value)) {
    throw new ValidationError(`${field} must be one of: ${allowed.join(", ")}.`);
  }
  return value;
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function requireUuid(value: unknown, field: string): string {
  if (!isUuid(value)) {
    throw new ValidationError(`${field} must be a valid id.`);
  }
  return value;
}

const ALLOCATION_TYPES = ["BOOKING", "INSTALLMENT", "DEV_CHARGE"] as const satisfies readonly AllocationType[];

export interface AllocationPlanEntry {
  type: AllocationType;
  target_id: string;
  amount: number;
  bmr_property_id: string | null;
}

export function requireAllocationPlan(value: unknown, totalAmount: string): AllocationPlanEntry[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError("A non-empty allocation plan is required.");
  }
  const entries: AllocationPlanEntry[] = [];
  let total = 0;
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) {
      throw new ValidationError("Allocation plan entries must be objects.");
    }
    const e = raw as Record<string, unknown>;
    const type = requireOneOf(e.type, "Allocation type", ALLOCATION_TYPES);
    const targetId = requireUuid(e.targetId ?? e.target_id, "Allocation target id");
    const amount = requireAmount(e.amount, "Allocation amount");
    let bmrPropertyId: string | null = null;
    if (e.bmrPropertyId != null && e.bmrPropertyId !== "") {
      bmrPropertyId = requireUuid(e.bmrPropertyId, "Allocation plot id");
    } else if (e.bmr_property_id != null && e.bmr_property_id !== "") {
      bmrPropertyId = requireUuid(e.bmr_property_id, "Allocation plot id");
    }
    entries.push({ type, target_id: targetId, amount: Number(amount), bmr_property_id: bmrPropertyId });
    total += Number(amount);
  }
  if (total.toFixed(2) !== Number(totalAmount).toFixed(2)) {
    throw new ValidationError(
      `Allocation plan total (${total.toFixed(2)}) must equal the payment amount (${totalAmount}).`
    );
  }
  return entries;
}

export interface MethodDetails {
  chequeNumber?: string | null;
  chequeDate?: string | null;
  bankName?: string | null;
  mobileBankingProvider?: string | null;
  transactionReference?: string | null;
}

export function requireMethodDetails(
  method: PaymentMethod,
  input: MethodDetails
): Required<MethodDetails> {
  let chequeNumber: string | null = null;
  let chequeDate: string | null = null;
  let bankName: string | null = null;
  let mobileBankingProvider: string | null = null;
  let transactionReference: string | null = null;

  if (method === "CHEQUE") {
    chequeNumber = requireString(input.chequeNumber, "Cheque number", 50);
    bankName = requireString(input.bankName, "Bank name", 100);
    if (input.chequeDate) chequeDate = requireDate(input.chequeDate, "Cheque date");
  } else if (method === "MOBILE_BANKING") {
    mobileBankingProvider = requireString(input.mobileBankingProvider, "Mobile banking provider", 50);
    transactionReference = requireString(input.transactionReference, "Transaction reference", 100);
  }

  return { chequeNumber, chequeDate, bankName, mobileBankingProvider, transactionReference };
}