import { requireAdmin } from "@/lib/server/auth";
import { checkRemovalDependencies, type RemovalDependencies } from "@/lib/repositories/dependency.repository";
import { createClient } from "@/lib/supabase/server";
import { ConflictError, NotFoundError } from "@/lib/server/errors";

export interface RemoveEntityInput {
  entityType: "customers" | "projects" | "properties" | "customer_documents" | "bmr_documents";
  entityId: string;
}

export interface RemoveEntityResult {
  dependencies: RemovalDependencies;
  removed: boolean;
}

export async function getRemovalDependencies(input: RemoveEntityInput): Promise<RemovalDependencies> {
  await requireAdmin();
  return checkRemovalDependencies(input.entityType, input.entityId);
}

export async function removeEntity(input: RemoveEntityInput): Promise<RemoveEntityResult> {
  const session = await requireAdmin();
  const { entityType, entityId } = input;

  const dependencies = await checkRemovalDependencies(entityType, entityId);

  if (!dependencies.canRemove) {
    const blockerDescriptions = dependencies.blockers.map((b) => b.description).join("; ");
    throw new ConflictError(`Cannot remove ${entityType}: ${blockerDescriptions}`);
  }

  const supabase = await createClient();

  try {
    switch (entityType) {
      case "customers": {
        const { error } = await supabase.rpc("remove_customer", {
          p_customer_id: entityId,
          p_actor_id: session.user.id,
        });
        if (error) throw error;
        break;
      }
      case "projects": {
        const { error } = await supabase.rpc("remove_project", {
          p_project_id: entityId,
          p_actor_id: session.user.id,
        });
        if (error) throw error;
        break;
      }
      case "properties": {
        const { error } = await supabase.rpc("remove_property", {
          p_property_id: entityId,
          p_actor_id: session.user.id,
        });
        if (error) throw error;
        break;
      }
      case "customer_documents": {
        const { error } = await supabase.rpc("remove_customer_document", {
          p_document_id: entityId,
          p_actor_id: session.user.id,
        });
        if (error) throw error;
        break;
      }
      case "bmr_documents": {
        const { error } = await supabase.rpc("remove_bmr_document", {
          p_document_id: entityId,
          p_actor_id: session.user.id,
        });
        if (error) throw error;
        break;
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("does not exist")) {
      throw new NotFoundError(`${entityType.slice(0, -1)} not found.`);
    }
    if (message.includes("already removed") || message.includes("already archived")) {
      throw new ConflictError(`${entityType.slice(0, -1)} is already removed.`);
    }
    if (message.includes("active BMR") || message.includes("current ownership") || 
        message.includes("booked propert") || message.includes("sold propert") ||
        message.includes("BMR link") || message.includes("BMR history") ||
        message.includes("AVAILABLE")) {
      throw new ConflictError(message.replace(/^remove_\w+: /, ""));
    }
    throw error;
  }

  return { dependencies, removed: true };
}