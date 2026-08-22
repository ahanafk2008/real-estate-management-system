import { requireAdmin } from "@/lib/server/auth";
import {
  attachLandRegistrationDocument,
  createLandRegistration,
  getLandRegistration,
  type AttachDocumentParams,
  type CreateLandRegistrationParams,
} from "@/lib/repositories/landRegistration.repository";
import {
  requireAmount,
  requireDate,
  requireOptionalString,
  requireString,
  requireUuid,
} from "@/lib/server/validation";
import { NotFoundError } from "@/lib/server/errors";

export interface CreateLandRegistrationInput {
  deedNumber: string;
  registrationDate: string;
  bmrId: string;
  purchaserName: string;
  sellerName: string;
  plotSize: string;
  plotSizeUnit: string;
  notes?: string | null;
}

export async function create(input: CreateLandRegistrationInput): Promise<string> {
  const session = await requireAdmin();
  const deedNumber = requireString(input.deedNumber, "Deed number", 100);
  const registrationDate = requireDate(input.registrationDate, "Registration date");
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const purchaserName = requireString(input.purchaserName, "Purchaser name", 200);
  const sellerName = requireString(input.sellerName, "Seller name", 200);
  const plotSize = Number(requireAmount(input.plotSize, "Plot size"));
  const plotSizeUnit = requireString(input.plotSizeUnit, "Plot size unit", 50);
  const notes = requireOptionalString(input.notes, 2000);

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

export async function attachDocument(input: AttachLandRegistrationDocumentInput): Promise<void> {
  await requireAdmin();
  const registrationId = requireUuid(input.registrationId, "Registration id");
  const existing = await getLandRegistration(registrationId);
  if (!existing) throw new NotFoundError("Land registration not found.");
  if (!input.storageKey || !input.fileName || !input.mimeType) {
    throw new Error("Document metadata is required.");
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
