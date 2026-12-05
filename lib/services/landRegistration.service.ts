import { requireCompanyMember } from "@/lib/server/auth";
import {
  attachLandRegistrationDocument,
  createLandRegistration,
  getLandRegistration,
  type AttachDocumentParams,
  type CreateLandRegistrationParams,
} from "@/lib/repositories/landRegistration.repository";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import {
  requireAmount,
  requireDate,
  requireOptionalString,
  requireString,
  requireUuid,
} from "@/lib/server/validation";
import { NotAdminError, NotFoundError, ValidationError } from "@/lib/server/errors";

export interface CreateLandRegistrationPlotInput {
  bmrPropertyId: string;
  mouza: string;
  khatian: string;
  dagNumber: string;
}

export interface CreateLandRegistrationInput {
  deedNumber: string;
  registrationDate: string;
  bmrId: string;
  purchaserName: string;
  sellerName: string;
  plotSize: string;
  plotSizeUnit: string;
  notes?: string | null;
  plots: CreateLandRegistrationPlotInput[];
}

export async function create(input: CreateLandRegistrationInput): Promise<string> {
  // Class A (normal operation): create_land_registration runs
  // require_company_member (00070).
  const session = await requireCompanyMember();
  const deedNumber = requireString(input.deedNumber, "Deed number", 100);
  const registrationDate = requireDate(input.registrationDate, "Registration date");
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const purchaserName = requireString(input.purchaserName, "Purchaser name", 200);
  const sellerName = requireString(input.sellerName, "Seller name", 200);
  const plotSize = Number(requireAmount(input.plotSize, "Plot size"));
  const plotSizeUnit = requireString(input.plotSizeUnit, "Plot size unit", 50);
  const notes = requireOptionalString(input.notes, 2000);

  // Per-plot land identifiers (00055): one entry per plot covered by the
  // combined registration.
  if (!Array.isArray(input.plots) || input.plots.length === 0) {
    throw new ValidationError("Land identifiers for at least one plot are required.");
  }
  if (input.plots.length > 100) {
    throw new ValidationError("At most 100 plots can be registered at once.");
  }
  const seenPlotIds = new Set<string>();
  const plots = input.plots.map((p) => {
    const bmrPropertyId = requireUuid(p.bmrPropertyId, "Plot id");
    if (seenPlotIds.has(bmrPropertyId)) {
      throw new ValidationError("Each plot can only appear once.");
    }
    seenPlotIds.add(bmrPropertyId);
    return {
      bmrPropertyId,
      mouza: requireString(p.mouza, "Mouza", 150),
      khatian: requireString(p.khatian, "Khatian", 150),
      dagNumber: requireString(p.dagNumber, "Dag number", 150),
    };
  });

  // Authoritative pre-validation. The database re-checks everything (INSERT
  // trigger + RPC), but the request should fail with a clear message before
  // hitting the wire. Financial figures are NEVER recomputed here — the
  // canonical v_bmr_ledger view is the source of truth.
  const bmr = await getBmr(bmrId);
  if (!bmr) throw new NotFoundError("BMR not found.");
  if (bmr.status !== "ACTIVE" && bmr.status !== "COMPLETED") {
    throw new ValidationError(
      `BMR #${bmr.bmr_number} is ${bmr.status}; only ACTIVE or COMPLETED BMRs can be registered.`
    );
  }
  const ledger = await getLedger(bmrId);
  if (!ledger) throw new NotFoundError("BMR ledger not found.");
  if (Number(ledger.remaining) !== 0) {
    throw new ValidationError(
      `BMR #${bmr.bmr_number} has an outstanding balance of ৳${Number(
        ledger.remaining
      ).toLocaleString("en-IN")}; the full price and all applicable company charges must be paid before registration.`
    );
  }

  const params: CreateLandRegistrationParams = {
    deedNumber,
    registrationDate,
    bmrId,
    purchaserName,
    sellerName,
    plotSize,
    plotSizeUnit,
    notes,
    registeredBy: session.user.id,
    plots,
  };
  return createLandRegistration(params);
}

export interface AttachLandRegistrationDocumentInput {
  registrationId: string;
  storageKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

/**
 * Part 2.8: land-registration deed writes follow the approved policy.
 * STAFF may perform only the first attachment (document_storage_key IS
 * NULL); STAFF must not replace, detach or remove an existing deed.
 * ADMIN may attach or replace an authorized deed, subject to existing
 * company and parent authorization. The company boundary stays with RLS
 * (getLandRegistration is RLS-scoped); this function only adds the role
 * gate. Legal-fact, owner, audit and delete protections are untouched.
 */
export async function attachDocument(input: AttachLandRegistrationDocumentInput): Promise<void> {
  const session = await requireCompanyMember();
  const registrationId = requireUuid(input.registrationId, "Registration id");
  const existing = await getLandRegistration(registrationId);
  if (!existing) throw new NotFoundError("Land registration not found.");
  if (!input.storageKey || !input.fileName || !input.mimeType) {
    throw new Error("Document metadata is required.");
  }
  // STAFF first-attach only: any deed-field change on an already-attached
  // row stays ADMIN-only (the 00080 database guard enforces the same rule
  // for direct authenticated updates).
  if (session.profile.role !== "ADMIN" && existing.document_storage_key !== null) {
    throw new NotAdminError("Deed document changes other than the first attach (NULL -> attached) are reserved for ADMIN.");
  }

  const params: AttachDocumentParams = {
    registrationId,
    storageKey: input.storageKey,
    fileName: input.fileName.slice(0, 255),
    fileSize: input.fileSize,
    mimeType: input.mimeType,
  };
  await attachLandRegistrationDocument(params);
}
