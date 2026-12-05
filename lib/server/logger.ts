import { randomUUID } from "node:crypto";
import type { AppError } from "@/lib/server/errors";

export function newRequestId(): string {
  return randomUUID();
}

export interface Logger {
  info(action: string, fields?: Record<string, unknown>): void;
  warn(action: string, fields?: Record<string, unknown>): void;
  error(action: string, error: AppError, fields?: Record<string, unknown>): void;
}

export function createLogger(requestId: string): Logger {
  return {
    info(action, fields) {
      log("info", { requestId, action, ...fields });
    },
    warn(action, fields) {
      log("warn", { requestId, action, ...fields });
    },
    error(action, error, fields) {
      log("error", { requestId, action, errorCode: error.code, message: error.message, ...fields });
    },
  };
}

function log(level: "info" | "warn" | "error", fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ level, ts: new Date().toISOString(), ...fields }));
}