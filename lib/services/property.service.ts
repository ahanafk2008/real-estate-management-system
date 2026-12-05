import { requireAdmin, requireCompanyMember } from "@/lib/server/auth";
import { createClient } from "@/lib/supabase/server";
import { throwOnError } from "@/lib/repositories/common";
import { getProject } from "@/lib/repositories/project.repository";
import {
  createProperty,
  getProperty,
  propertyHasBmrLinks,
  updateProperty,
  type UpdatePropertyParams,
} from "@/lib/repositories/property.repository";
import { requireOneOf, requireOptionalString, requireString, requireUuid } from "@/lib/server/validation";
import { ConflictError, NotFoundError } from "@/lib/server/errors";
import type { PropertyStatus } from "@/lib/supabase/types";

const PROPERTY_STATUSES = ["AVAILABLE", "BOOKED", "SOLD"] as const satisfies readonly PropertyStatus[];

export interface CreatePropertyInput {
  projectId: string;
  plotNumber: string;
  size: string;
  sizeUnit: string;
  price: string;
  status: string;
  notes: string;
}

export async function create(input: CreatePropertyInput): Promise<string> {
  // Class A (normal operation): any company member may add a property.
  await requireCompanyMember();
  const projectId = requireUuid(input.projectId, "Project");
  const project = await getProject(projectId);
  if (!project) throw new NotFoundError("Project not found.");

  const plotNumber = requireString(input.plotNumber, "Plot number", 100);
  const duplicate = await getPropertyByPlot(projectId, plotNumber);
  if (duplicate) throw new ConflictError("A property with this plot number already exists in the project.");

  const size = input.size === "" ? null : Number(input.size);
  if (size !== null && (Number.isNaN(size) || size < 0)) {
    throw new Error("Size must be a non-negative number.");
  }
  const price = input.price.trim() === "" ? null : Number(input.price);
  if (price !== null && (Number.isNaN(price) || price < 0)) {
    throw new Error("Price must be a non-negative amount.");
  }

  return createProperty({
    projectId,
    plotNumber,
    size,
    sizeUnit: requireOptionalString(input.sizeUnit, 50),
    price,
    status: input.status === "" ? "AVAILABLE" : requireOneOf(input.status, "Status", PROPERTY_STATUSES),
    notes: requireOptionalString(input.notes, 1000),
  });
}

async function getPropertyByPlot(projectId: string, plotNumber: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("properties")
    .select("id")
    .eq("project_id", projectId)
    .eq("plot_number", plotNumber)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export interface UpdatePropertyInput {
  id: string;
  size: string;
  sizeUnit: string;
  price: string;
  notes: string;
}

export async function update(input: UpdatePropertyInput): Promise<void> {
  // Class A (normal operation): any company member may edit a property.
  await requireCompanyMember();
  const id = requireUuid(input.id, "Property id");
  const existing = await getProperty(id);
  if (!existing) throw new NotFoundError("Property not found.");

  const size = input.size === "" ? null : Number(input.size);
  if (size !== null && (Number.isNaN(size) || size < 0)) {
    throw new Error("Size must be a non-negative number.");
  }
  const price = input.price.trim() === "" ? null : Number(input.price);
  if (price !== null && (Number.isNaN(price) || price < 0)) {
    throw new Error("Price must be a non-negative amount.");
  }

  const params: UpdatePropertyParams = {
    size,
    sizeUnit: requireOptionalString(input.sizeUnit, 50),
    price,
    notes: requireOptionalString(input.notes, 1000),
  };
  await updateProperty(id, params);
}

/** Class B (destructive): removing a property stays ADMIN-only. */
export async function remove(input: { id: string }): Promise<void> {
  await requireAdmin();
  const id = requireUuid(input.id, "Property id");
  const existing = await getProperty(id);
  if (!existing || existing.deleted_at) throw new NotFoundError("Property not found.");
  if (existing.status !== "AVAILABLE") throw new ConflictError("Only AVAILABLE properties can be removed.");
  if (await propertyHasBmrLinks(id)) throw new ConflictError("Property has BMR history and cannot be removed.");
}
