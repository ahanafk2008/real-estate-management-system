import type { PostgrestError } from "@supabase/supabase-js";

export type ErrorCode =
  | "VALIDATION"
  | "AUTH"
  | "CONFLICT"
  | "NOT_ACTIVE"
  | "NOT_ADMIN"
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