"use server";

import { fail, mapError, ok, ValidationError, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { requireStaffForMfaFlow } from "@/lib/server/auth";
import { requireString } from "@/lib/server/validation";
import { headers } from "next/headers";
import {
  beginTotpEnrollment,
  completeTotpEnrollment,
  consumeRecoveryCode,
  disableMfa,
  regenerateRecoveryCodes,
  safeNextPath,
  verifyTotpChallenge,
  type RecoveryCodeSet,
  type TotpEnrollment,
} from "@/lib/server/mfa";
import { checkRateLimit, getClientIdentifier, AUTH_RATE_LIMITS } from "@/lib/server/rate-limit";

/*
 * MFA server actions.
 *
 * Every action logs ONLY ids and outcome fields — never a TOTP code, a
 * recovery code, or a secret. All MFA actions run behind
 * requireStaffForMfaFlow() (authenticated + active profile) because the
 * caller IS the second factor being established or verified; the services in
 * lib/server/mfa.ts additionally require a fresh TOTP verification for every
 * destructive or security-relevant operation (disable, regenerate).
 */

function readTotpCode(formData: FormData): string {
  const value = requireString(formData.get("code"), "Verification code", 12).trim();
  if (!/^\d{6}$/.test(value)) {
    throw new ValidationError("Enter the 6-digit code from your authenticator app.");
  }
  return value;
}

function readRecoveryCode(formData: FormData): string {
  return requireString(formData.get("code"), "Recovery code", 128).trim();
}

function readFactorId(formData: FormData): string {
  return requireString(formData.get("factorId"), "Authenticator factor", 64).trim();
}

function readNext(formData: FormData): string {
  const raw = formData.get("next");
  return safeNextPath(typeof raw === "string" ? raw : undefined);
}

export async function beginTotpEnrollmentAction(): Promise<ActionResult<TotpEnrollment>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaffForMfaFlow();
    const enrollment = await beginTotpEnrollment();
    logger.info("mfa-enroll-begin", { actorId: session.user.id, factorId: enrollment.factorId });
    return ok(enrollment);
  } catch (error) {
    logger.error("mfa-enroll-begin", mapError(error));
    return fail(error);
  }
}

export async function completeTotpEnrollmentAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ recoveryCodes: string[]; next: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaffForMfaFlow();
    const factorId = readFactorId(formData);
    const code = readTotpCode(formData);
    const result: RecoveryCodeSet = await completeTotpEnrollment(factorId, code);
    const next = readNext(formData);
    logger.info("mfa-enroll-complete", { actorId: session.user.id, factorId });
    return ok({ recoveryCodes: result.codes, next });
  } catch (error) {
    logger.error("mfa-enroll-complete", mapError(error));
    return fail(error);
  }
}

export async function verifyTotpChallengeAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ next: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);

  // Rate limiting
  const headersList = await headers();
  const clientIp = getClientIdentifier({ headers: { get: (name: string) => headersList.get(name) } } as Request);
  const rateLimit = await checkRateLimit(clientIp, AUTH_RATE_LIMITS.mfaChallenge);
  if (!rateLimit.allowed) {
    logger.warn("mfa-challenge-totp rate limited", { ip: clientIp });
    return fail(new ValidationError(`Too many MFA attempts. Please try again in ${rateLimit.retryAfter} seconds.`));
  }

  try {
    const session = await requireStaffForMfaFlow();
    const factorId = readFactorId(formData);
    const code = readTotpCode(formData);
    await verifyTotpChallenge(factorId, code);
    const next = readNext(formData);
    logger.info("mfa-challenge-totp", { actorId: session.user.id, factorId });
    return ok({ next });
  } catch (error) {
    logger.error("mfa-challenge-totp", mapError(error));
    return fail(error);
  }
}

export async function verifyRecoveryCodeAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ next: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);

  // Rate limiting
  const headersList = await headers();
  const clientIp = getClientIdentifier({ headers: { get: (name: string) => headersList.get(name) } } as Request);
  const rateLimit = await checkRateLimit(clientIp, AUTH_RATE_LIMITS.recoveryCode);
  if (!rateLimit.allowed) {
    logger.warn("mfa-challenge-recovery rate limited", { ip: clientIp });
    return fail(new ValidationError(`Too many recovery code attempts. Please try again in ${rateLimit.retryAfter} seconds.`));
  }

  try {
    const session = await requireStaffForMfaFlow();
    const code = readRecoveryCode(formData);
    await consumeRecoveryCode(code);
    const next = readNext(formData);
    logger.info("mfa-challenge-recovery", { actorId: session.user.id });
    return ok({ next });
  } catch (error) {
    logger.error("mfa-challenge-recovery", mapError(error));
    return fail(error);
  }
}

export async function regenerateRecoveryCodesAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ recoveryCodes: string[] }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaffForMfaFlow();
    const factorId = readFactorId(formData);
    const code = readTotpCode(formData);
    const result: RecoveryCodeSet = await regenerateRecoveryCodes(factorId, code);
    logger.info("mfa-recovery-regenerate", { actorId: session.user.id, factorId });
    return ok({ recoveryCodes: result.codes });
  } catch (error) {
    logger.error("mfa-recovery-regenerate", mapError(error));
    return fail(error);
  }
}

export async function disableMfaAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<undefined>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaffForMfaFlow();
    const factorId = readFactorId(formData);
    const code = readTotpCode(formData);
    await disableMfa(factorId, code);
    logger.info("mfa-disable", { actorId: session.user.id, factorId });
    return ok(undefined);
  } catch (error) {
    logger.error("mfa-disable", mapError(error));
    return fail(error);
  }
}
