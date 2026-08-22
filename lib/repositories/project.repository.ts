import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { throwOnError } from "./common";

export type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
export type ProjectStatus = ProjectRow["status"];

export async function listProjects(options: { status?: "ACTIVE" | "ARCHIVED" } = {}): Promise<ProjectRow[]> {
  const supabase = await createClient();
  let query = supabase.from("projects").select("*").is("deleted_at", null);
  if (options.status) query = query.eq("status", options.status);
  const { data, error } = await query.order("name");
  if (error) throwOnError(error);
  return data ?? [];
}

export async function getProject(id: string): Promise<ProjectRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function getProjectsByIds(ids: string[]): Promise<ProjectRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("projects").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export interface CreateProjectParams {
  name: string;
  location: string | null;
  status: ProjectStatus;
}

export async function createProject(params: CreateProjectParams): Promise<ProjectRow> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .insert({ name: params.name, location: params.location, status: params.status })
    .select()
    .single();
  if (error) throwOnError(error);
  return data;
}

export interface UpdateProjectParams {
  name: string;
  location: string | null;
  status: ProjectStatus;
}

export async function updateProject(id: string, params: UpdateProjectParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("projects")
    .update({ name: params.name, location: params.location, status: params.status })
    .eq("id", id);
  if (error) throwOnError(error);
}

export interface ProjectDependencyCounts {
  bmrAccounts: { active: number; total: number };
  properties: { available: number; booked: number; sold: number; total: number };
}

export async function getProjectDependencyCounts(id: string): Promise<ProjectDependencyCounts> {
  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("bmr_accounts").select("id", { count: "exact", head: true }).eq("project_id", id).eq("status", "ACTIVE"),
    supabase.from("bmr_accounts").select("id", { count: "exact", head: true }).eq("project_id", id),
    supabase.from("properties").select("id", { count: "exact", head: true }).eq("project_id", id).eq("status", "AVAILABLE").is("deleted_at", null),
    supabase.from("properties").select("id", { count: "exact", head: true }).eq("project_id", id).eq("status", "BOOKED").is("deleted_at", null),
    supabase.from("properties").select("id", { count: "exact", head: true }).eq("project_id", id).eq("status", "SOLD").is("deleted_at", null),
    supabase.from("properties").select("id", { count: "exact", head: true }).eq("project_id", id).is("deleted_at", null),
  ]);

  const [bmrActive, bmrTotal, propsAvailable, propsBooked, propsSold, propsTotal] = results;

  if (bmrActive.error) throwOnError(bmrActive.error);
  if (bmrTotal.error) throwOnError(bmrTotal.error);
  if (propsAvailable.error) throwOnError(propsAvailable.error);
  if (propsBooked.error) throwOnError(propsBooked.error);
  if (propsSold.error) throwOnError(propsSold.error);
  if (propsTotal.error) throwOnError(propsTotal.error);

  return {
    bmrAccounts: { active: bmrActive.count ?? 0, total: bmrTotal.count ?? 0 },
    properties: {
      available: propsAvailable.count ?? 0,
      booked: propsBooked.count ?? 0,
      sold: propsSold.count ?? 0,
      total: propsTotal.count ?? 0,
    },
  };
}
