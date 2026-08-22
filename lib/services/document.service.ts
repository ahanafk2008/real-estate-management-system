import { requireAdmin } from "@/lib/server/auth";
import {
  getBmrDocument,
  getCustomerDocument,
  insertBmrDocument,
  insertCustomerDocument,
  type DocumentMimeType,
  type InsertBmrDocumentParams,
  type InsertCustomerDocumentParams,
} from "@/lib/repositories/document.repository";
import { NotFoundError } from "@/lib/server/errors";
import { requireOneOf, requireUuid } from "@/lib/server/validation";
import type { DocumentTypeBmr, DocumentTypeCustomer } from "@/lib/supabase/types";

const CUSTOMER_TYPES = ["NID_FRONT", "NID_BACK", "PHOTO", "NOMINEE", "SUCCESSOR_CERTIFICATE", "OTHER"] as const satisfies readonly DocumentTypeCustomer[];
const BMR_TYPES = ["BOOKING_FORM", "TRANSFER", "RECEIPT", "REFUND_RECEIPT", "SUCCESSOR_CERTIFICATE", "OTHER"] as const satisfies readonly DocumentTypeBmr[];

export interface AttachDocumentInput {
  entityId: string;
  documentType: string;
  storageKey: string;
  fileName: string;
  fileSize: number;
  mimeType: DocumentMimeType;
}

export async function attachCustomerDocument(input: AttachDocumentInput): Promise<void> {
  const session = await requireAdmin();
  const customerId = requireUuid(input.entityId, "Customer id");
  const documentType = requireOneOf(input.documentType, "Document type", CUSTOMER_TYPES);
  const params: InsertCustomerDocumentParams = {
    customerId,
    documentType,
    storageKey: input.storageKey,
    originalFilename: input.fileName.slice(0, 255),
    mimeType: input.mimeType,
    fileSizeBytes: input.fileSize,
    uploadedBy: session.user.id,
  };
  await insertCustomerDocument(params);
}

export async function attachBmrDocument(input: AttachDocumentInput): Promise<void> {
  const session = await requireAdmin();
  const bmrId = requireUuid(input.entityId, "BMR id");
  const documentType = requireOneOf(input.documentType, "Document type", BMR_TYPES);
  const params: InsertBmrDocumentParams = {
    bmrId,
    documentType,
    storageKey: input.storageKey,
    originalFilename: input.fileName.slice(0, 255),
    mimeType: input.mimeType,
    fileSizeBytes: input.fileSize,
    uploadedBy: session.user.id,
  };
  await insertBmrDocument(params);
}

export async function remove(input: { kind: "customer" | "bmr"; id: string }): Promise<void> {
  await requireAdmin();
  const id = requireUuid(input.id, "Document id");
  const existing = input.kind === "customer" ? await getCustomerDocument(id) : await getBmrDocument(id);
  if (!existing) throw new NotFoundError("Document not found.");
}
