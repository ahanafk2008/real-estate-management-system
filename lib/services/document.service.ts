import { requireAdmin } from "@/lib/server/auth";
import {
  insertBmrDocument,
  insertCustomerDocument,
  type DocumentMimeType,
  type InsertBmrDocumentParams,
  type InsertCustomerDocumentParams,
} from "@/lib/repositories/document.repository";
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
