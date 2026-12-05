import { requireCompanyMember } from "@/lib/server/auth";
import {
  insertBmrDocument,
  insertCustomerDocument,
  type DocumentMimeType,
  type InsertBmrDocumentParams,
  type InsertCustomerDocumentParams,
} from "@/lib/repositories/document.repository";
import { getBmr } from "@/lib/repositories/bmr.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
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
  const session = await requireCompanyMember();
  const customerId = requireUuid(input.entityId, "Customer id");
  const documentType = requireOneOf(input.documentType, "Document type", CUSTOMER_TYPES);
  // Stage 1 (Part 2.7): validate the parent through the caller's
  // RLS-scoped client BEFORE any Storage write happens upstream. getCustomer
  // uses createClient() (anon key + session cookies), so a missing,
  // out-of-company, or otherwise invisible parent resolves to null and is
  // rejected with a non-enumerating 404. Never use a service-role client
  // here — that would bypass RLS and defeat the check.
  const parent = await getCustomer(customerId);
  if (!parent || parent.deleted_at !== null) {
    throw new NotFoundError("Document not found.");
  }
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
  const session = await requireCompanyMember();
  const bmrId = requireUuid(input.entityId, "BMR id");
  const documentType = requireOneOf(input.documentType, "Document type", BMR_TYPES);
  // Stage 1 (Part 2.7): same parent-lifecycle gate as above. COMPLETED BMRs
  // stay eligible — only CANCELLED (plus missing/out-of-company) rejects.
  const parent = await getBmr(bmrId);
  if (!parent || parent.status === "CANCELLED") {
    throw new NotFoundError("Document not found.");
  }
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
