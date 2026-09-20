"use server";

import { create, type CreateLandRegistrationInput } from "@/lib/services/landRegistration.service";
import { requireStaff } from "@/lib/server/auth";
import { requireUuid } from "@/lib/server/validation";
import { getBmr, listBmrProperties } from "@/lib/repositories/bmr.repository";
import { getPropertiesByIds } from "@/lib/repositories/property.repository";
import { fail, mapError, ok, NotFoundError, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function landRegistrationCreateAction(
  input: CreateLandRegistrationInput
): Promise<ActionResult<{ registrationId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const registrationId = await create(input);
    logger.info("land-registration-create", { bmrId: input.bmrId, deedNumber: input.deedNumber });
    return ok({ registrationId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("land-registration-create", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}

export interface LandRegistrationBmrPlot {
  bmr_property_id: string;
  plot_number: string;
  size: number | null;
  size_unit: string | null;
}

export async function landRegistrationBmrPlotsAction(
  bmrId: string
): Promise<ActionResult<LandRegistrationBmrPlot[]>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    // Read-only helper for the land-registration form (class A creation flow).
    await requireStaff();
    const id = requireUuid(bmrId, "BMR id");
    const bmr = await getBmr(id);
    if (!bmr) throw new NotFoundError("BMR not found.");

    // The combined registration covers the BMR's actual property set; cancelled
    // plot links are no longer part of it.
    const links = (await listBmrProperties(id)).filter((l) => l.status !== "CANCELLED");
    const properties = await getPropertiesByIds(links.map((l) => l.property_id));
    const propertyMap = new Map(properties.map((p) => [p.id, p]));
    return ok(
      links.map((l) => {
        const p = propertyMap.get(l.property_id);
        return {
          bmr_property_id: l.id,
          plot_number: p?.plot_number ?? "—",
          size: p?.size ?? null,
          size_unit: p?.size_unit ?? null,
        };
      })
    );
  } catch (error) {
    const mapped = mapError(error);
    logger.error("land-registration-bmr-plots", mapped, { bmrId });
    return fail(error);
  }
}
