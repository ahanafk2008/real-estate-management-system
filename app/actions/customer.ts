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
  const input = {
    fullName: String(formData.get("fullName") ?? ""),
    fatherName: String(formData.get("fatherName") ?? "") || null,
    motherName: String(formData.get("motherName") ?? "") || null,
    dateOfBirth: String(formData.get("dateOfBirth") ?? "") || null,
    phone: String(formData.get("phone") ?? ""),
    alternatePhone: String(formData.get("alternatePhone") ?? "") || null,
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
  const input = {
    id,
    fullName: String(formData.get("fullName") ?? ""),
    fatherName: String(formData.get("fatherName") ?? "") || null,
    motherName: String(formData.get("motherName") ?? "") || null,
    dateOfBirth: String(formData.get("dateOfBirth") ?? "") || null,
    phone: String(formData.get("phone") ?? ""),
    alternatePhone: String(formData.get("alternatePhone") ?? "") || null,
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
