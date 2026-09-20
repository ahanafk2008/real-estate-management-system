import type { PostgrestError } from "@supabase/supabase-js";

export type ErrorCode =
  | "VALIDATION"
  | "AUTH"
  | "MFA_REQUIRED"
  | "CONFLICT"
  | "NOT_ACTIVE"
  | "NOT_ADMIN"
  | "NOT_COMPANY_MEMBER"
  | "LIMIT_EXCEEDED"
  | "NOT_FOUND"
  | "UNKNOWN";

export class AppError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super("VALIDATION", message);
  }
}

export class AuthError extends AppError {
  constructor(message: string) {
    super("AUTH", message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super("CONFLICT", message);
  }
}

export class NotActiveError extends AppError {
  constructor(message = "Your account is deactivated.") {
    super("NOT_ACTIVE", message);
  }
}

export class NotAdminError extends AppError {
  constructor(message = "You do not have ADMIN access.") {
    super("NOT_ADMIN", message);
  }
}

/**
 * Raised when an authenticated, active session is not attached to a company.
 * Mirrors `public.require_company_member()` (migration 00070): every normal
 * company operation requires a company membership; a profile without a
 * `company_id` is refused exactly like the database refuses it.
 */
export class NotCompanyMemberError extends AppError {
  constructor(message = "Your account is not attached to a company. Ask an ADMIN to add you to the company.") {
    super("NOT_COMPANY_MEMBER", message);
  }
}

export class LimitExceededError extends AppError {
  constructor(message: string) {
    super("LIMIT_EXCEEDED", message);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super("NOT_FOUND", message);
  }
}

/**
 * Raised when a session is authenticated but has not satisfied the MFA
 * requirement: either no TOTP factor is enrolled (mandatory for ADMIN) or the
 * session has not completed the second verification step (AAL2 / recovery
 * grant). proxy.ts mirrors this gate for routing; this class is the
 * authoritative error for server actions and layouts.
 */
export class MfaRequiredError extends AppError {
  constructor(message = "Two-factor verification is required to continue.") {
    super("MFA_REQUIRED", message);
  }
}

export class UnknownError extends AppError {
  constructor(message: string) {
    super("UNKNOWN", message);
  }
}

function isPostgrestError(e: unknown): e is PostgrestError {
  return typeof e === "object" && e !== null && "message" in e && "code" in e;
}

export function mapError(error: unknown): AppError {
  if (error instanceof AppError) return error;

  if (isPostgrestError(error)) {
    switch (error.code) {
      case "23505":
        return new ConflictError(error.message);
      case "23514":
      case "23502":
      case "23503":
      case "22P02":
        return new ValidationError(error.message);
      case "42501":
        return new NotAdminError(error.message);
      case "40001":
        return new ConflictError(error.message);
      case "P0001":
      default:
        return new UnknownError(error.message);
    }
  }

  const message = error instanceof Error ? error.message : "An unexpected error occurred.";
  return new UnknownError(message);
}

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string } };

export function ok<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function fail(error: unknown): ActionResult<never> {
  const mapped = mapError(error);
  return { ok: false, error: { code: mapped.code, message: mapped.message } };
}