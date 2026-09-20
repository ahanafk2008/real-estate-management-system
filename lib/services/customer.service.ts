import { requireAdmin, requireCompanyMember } from "@/lib/server/auth";
import {
  createCustomer,
  getCustomer,
  getCustomerDependencyCounts,
  type CreateCustomerParams,
  type CustomerDependencyCounts,
  type UpdateCustomerParams,
  updateCustomer,
} from "@/lib/repositories/customer.repository";
import { ConflictError, NotFoundError } from "@/lib/server/errors";
import {
  requireOptionalString,
  requireString,
  requireUuid,
} from "@/lib/server/validation";

export interface CreateCustomerInput {
  fullName: string;
  fatherName?: string | null;
  motherName?: string | null;
  dateOfBirth?: string | null;
  phone?: string;
  alternatePhone?: string | null;
  email?: string | null;
  nid?: string | null;
  address?: string | null;
  profession?: string | null;
}

/** Build the normalized phone list from the legacy primary/alternate inputs. */
function phonesFromLegacy(phone: string | undefined, alternatePhone: string | null | undefined) {
  const phones: Array<{ phone_number: string; is_primary: boolean }> = [];
  const primary = requireOptionalString(phone ?? "", 30);
  if (primary) phones.push({ phone_number: primary, is_primary: true });
  const alternate = requireOptionalString(alternatePhone ?? "", 30);
  if (alternate) phones.push({ phone_number: alternate, is_primary: false });
  return phones;
}

export async function create(input: CreateCustomerInput): Promise<string> {
  // Class A (normal operation): any company member may add a customer.
  await requireCompanyMember();
  const params: CreateCustomerParams = {
    fullName: requireString(input.fullName, "Full name", 200),
    fatherName: requireOptionalString(input.fatherName, 200),
    motherName: requireOptionalString(input.motherName, 200),
    dateOfBirth: requireOptionalString(input.dateOfBirth, 10),
    phones: phonesFromLegacy(input.phone, input.alternatePhone),
    email: requireOptionalString(input.email, 200),
    nid: requireOptionalString(input.nid, 50),
    address: requireOptionalString(input.address, 500),
    profession: requireOptionalString(input.profession, 200),
  };
  return createCustomer(params);
}

export interface UpdateCustomerInput {
  id: string;
  fullName: string;
  fatherName?: string | null;
  motherName?: string | null;
  dateOfBirth?: string | null;
  /** Normalized phone list; replaces the customer's phone set when provided. */
  phones?: Array<{ id?: string; phone_number: string; is_primary?: boolean }>;
  email?: string | null;
  nid?: string | null;
  address?: string | null;
  profession?: string | null;
}

export async function update(input: UpdateCustomerInput): Promise<void> {
  // Class A (normal operation): any company member may edit a customer.
  await requireCompanyMember();
  const { id, phones, ...fields } = input;
  if (!id) throw new NotFoundError("Customer not found.");
  const existing = await getCustomer(id);
  if (!existing) throw new NotFoundError("Customer not found.");
  const params: UpdateCustomerParams = {
    fullName: requireString(fields.fullName, "Full name", 200),
    fatherName: requireOptionalString(fields.fatherName, 200),
    motherName: requireOptionalString(fields.motherName, 200),
    dateOfBirth: requireOptionalString(fields.dateOfBirth, 10),
    phones: phones?.map((p, idx) => ({
      id: p.id,
      phone_number: requireString(p.phone_number, "Phone number", 30),
      is_primary: p.is_primary ?? idx === 0,
    })),
    email: requireOptionalString(fields.email, 200),
    nid: requireOptionalString(fields.nid, 50),
    address: requireOptionalString(fields.address, 500),
    profession: requireOptionalString(fields.profession, 200),
  };
  await updateCustomer(id, params);
}

/** Class B (destructive): dependency probing only feeds the ADMIN delete flow. */
export async function getCustomerDependencies(id: string): Promise<CustomerDependencyCounts> {
  await requireAdmin();
  return getCustomerDependencyCounts(id);
}

/** Class B (destructive): deleting a customer stays ADMIN-only. */
export async function remove(input: { id: string }): Promise<{ dependencyCounts: CustomerDependencyCounts }> {
  await requireAdmin();
  const id = requireUuid(input.id, "Customer id");
  const existing = await getCustomer(id);
  if (!existing || existing.deleted_at) throw new NotFoundError("Customer not found.");
  const dependencyCounts = await getCustomerDependencyCounts(id);
  // The genuine removal blocker is an ACTIVE BMR. Open ownership periods are the
  // same relationship (bmr_accounts.customer_id is synced from ownership_history)
  // and are preserved as history, so they do not block removal here (see
  // DEPENDENCY_MATRIX.md and migration 00040 for the full audit trail).
  if (dependencyCounts.bmrAccounts.active > 0) {
    throw new ConflictError("Customer has active BMR accounts. Cancel or complete the BMR before removing the customer.");
  }
  return { dependencyCounts };
}
