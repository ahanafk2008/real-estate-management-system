"use server";

import { create, getCustomerDependencies, remove, update } from "@/lib/services/customer.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import type { CustomerDependencyCounts } from "@/lib/repositories/customer.repository";

export async function customerCreateAction(
  prevState: ActionResult<{ customerId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ customerId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);

  // Parse the normalized phone set from JSON (same logic as update action)
  let phones: Array<{ phone_number: string; is_primary?: boolean }> | undefined;
  const phonesRaw = String(formData.get("phones") ?? "");
  if (phonesRaw) {
    try {
      const parsed: unknown = JSON.parse(phonesRaw);
      if (Array.isArray(parsed)) {
        phones = parsed
          .filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null)
          .map((p) => ({
            phone_number: String(p.phone_number ?? "").trim(),
            is_primary: p.is_primary === true,
          }))
          .filter((p) => p.phone_number.length > 0);
      }
    } catch {
      phones = undefined;
    }
  }

  const input = {
    fullName: String(formData.get("fullName") ?? ""),
    fatherName: String(formData.get("fatherName") ?? "") || null,
    motherName: String(formData.get("motherName") ?? "") || null,
    dateOfBirth: String(formData.get("dateOfBirth") ?? "") || null,
    phones,
    email: String(formData.get("email") ?? "") || null,
    nid: String(formData.get("nid") ?? "") || null,
    address: String(formData.get("address") ?? "") || null,
    profession: String(formData.get("profession") ?? "") || null,
  };
  try {
    const customerId = await create(input);
    logger.info("customer-create", { customerId });
    return ok({ customerId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("customer-create", mapped, { fullName: input.fullName });
    return fail(error);
  }
}

export async function customerUpdateAction(
  prevState: ActionResult<{ customerId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ customerId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const id = String(formData.get("id") ?? "");

  // The edit dialog submits the normalized phone set as JSON. Parse leniently:
  // absent/invalid JSON means "leave the phone set untouched".
  let phones: Array<{ id?: string; phone_number: string; is_primary?: boolean }> | undefined;
  const phonesRaw = String(formData.get("phones") ?? "");
  if (phonesRaw) {
    try {
      const parsed: unknown = JSON.parse(phonesRaw);
      if (Array.isArray(parsed)) {
        phones = parsed
          .filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null)
          .map((p) => ({
            id: typeof p.id === "string" && p.id ? p.id : undefined,
            phone_number: String(p.phone_number ?? "").trim(),
            is_primary: p.is_primary === true,
          }))
          .filter((p) => p.phone_number.length > 0);
      }
    } catch {
      phones = undefined;
    }
  }

  const input = {
    id,
    fullName: String(formData.get("fullName") ?? ""),
    fatherName: String(formData.get("fatherName") ?? "") || null,
    motherName: String(formData.get("motherName") ?? "") || null,
    dateOfBirth: String(formData.get("dateOfBirth") ?? "") || null,
    phones,
    email: String(formData.get("email") ?? "") || null,
    nid: String(formData.get("nid") ?? "") || null,
    address: String(formData.get("address") ?? "") || null,
    profession: String(formData.get("profession") ?? "") || null,
  };
  try {
    await update(input);
    logger.info("customer-update", { customerId: id });
    return ok({ customerId: id });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("customer-update", mapped, { customerId: id });
    return fail(error);
  }
}

export async function customerRemoveAction(input: { customerId: string }): Promise<ActionResult<{ customerId: string; dependencyCounts: CustomerDependencyCounts }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const result = await remove({ id: input.customerId });
    logger.info("customer-remove", { customerId: input.customerId });
    return ok({ customerId: input.customerId, dependencyCounts: result.dependencyCounts });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("customer-remove", mapped, { customerId: input.customerId });
    return fail(error);
  }
}

export async function customerGetDependenciesAction(input: { customerId: string }): Promise<ActionResult<{ dependencyCounts: CustomerDependencyCounts }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const dependencyCounts = await getCustomerDependencies(input.customerId);
    logger.info("customer-get-dependencies", { customerId: input.customerId });
    return ok({ dependencyCounts });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("customer-get-dependencies", mapped, { customerId: input.customerId });
    return fail(error);
  }
}
