import { requireAdmin } from "@/lib/server/auth";
import {
  createCustomer,
  getCustomer,
  getCustomerDependencyCounts,
  type CreateCustomerParams,
  type CustomerDependencyCounts,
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
  phone: string;
  alternatePhone?: string | null;
  email?: string | null;
  nid?: string | null;
  address?: string | null;
  profession?: string | null;
}

export async function create(input: CreateCustomerInput): Promise<string> {
  await requireAdmin();
  const params: CreateCustomerParams = {
    fullName: requireString(input.fullName, "Full name", 200),
    fatherName: requireOptionalString(input.fatherName, 200),
    motherName: requireOptionalString(input.motherName, 200),
    dateOfBirth: requireOptionalString(input.dateOfBirth, 10),
    phone: requireString(input.phone, "Phone", 30),
    alternatePhone: requireOptionalString(input.alternatePhone, 30),
    email: requireOptionalString(input.email, 200),
    nid: requireOptionalString(input.nid, 50),
    address: requireOptionalString(input.address, 500),
    profession: requireOptionalString(input.profession, 200),
  };
  return createCustomer(params);
}

export async function update(input: CreateCustomerInput & { id: string }): Promise<void> {
  await requireAdmin();
  const { id, ...fields } = input;
  if (!id) throw new NotFoundError("Customer not found.");
  const existing = await getCustomer(id);
  if (!existing) throw new NotFoundError("Customer not found.");
  const params: CreateCustomerParams = {
    fullName: requireString(fields.fullName, "Full name", 200),
    fatherName: requireOptionalString(fields.fatherName, 200),
    motherName: requireOptionalString(fields.motherName, 200),
    dateOfBirth: requireOptionalString(fields.dateOfBirth, 10),
    phone: requireString(fields.phone, "Phone", 30),
    alternatePhone: requireOptionalString(fields.alternatePhone, 30),
    email: requireOptionalString(fields.email, 200),
    nid: requireOptionalString(fields.nid, 50),
    address: requireOptionalString(fields.address, 500),
    profession: requireOptionalString(fields.profession, 200),
  };
  await updateCustomer(id, params);
}

export async function getCustomerDependencies(id: string): Promise<CustomerDependencyCounts> {
  await requireAdmin();
  return getCustomerDependencyCounts(id);
}

export async function remove(input: { id: string }): Promise<{ dependencyCounts: CustomerDependencyCounts }> {
  await requireAdmin();
  const id = requireUuid(input.id, "Customer id");
  const existing = await getCustomer(id);
  if (!existing || existing.deleted_at) throw new NotFoundError("Customer not found.");
  const dependencyCounts = await getCustomerDependencyCounts(id);
  if (dependencyCounts.bmrAccounts.active > 0 || dependencyCounts.ownershipHistory.current > 0) {
    throw new ConflictError("Customer has active BMR accounts or current ownership. Cannot remove until resolved.");
  }
  return { dependencyCounts };
}
