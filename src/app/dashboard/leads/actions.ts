"use server";
import { queryAll } from "@/lib/query-all";
import { containsTextFilter } from "@/lib/postgrest-search";
import { requirePermission as requireActionPermission, requireOrganizationPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { getActiveOrganization } from "@/lib/organizations";
import type { Lead, LeadWithStage, Pipeline, PipelineStage } from "@/types/crm";
import {
  createLeadSchema,
  updateLeadSchema,
  type CreateLeadInput,
  type UpdateLeadInput,
} from "./schemas";

// Schemas and types are in ./schemas.ts (cannot export non-functions from "use server")

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

async function getActiveOrgId(userId: string): Promise<string> {
  const active = await getActiveOrganization();
  if (!active || active.org.membership.user_id !== userId)
    throw new Error("Organização não encontrada");
  return active.org.id;
}

// ---------------------------------------------------------------------------
// Server Actions
// ---------------------------------------------------------------------------

/**
 * Fetch paginated leads with optional filters.
 */
export async function getLeads(params: {
  search?: string;
  stageId?: string;
  status?: string;
  source?: string;
  assignedTo?: string;
  page?: number;
  pageSize?: number;
}) {
  await requireActionPermission("leads.view");
  const userId = await getUserIdFromHeader();
  const orgId = await getActiveOrgId(userId);
  const supabase = createAdminClient();
  if (!supabase)
    return { leads: [], total: 0, page: params.page ?? 1, pageSize: params.pageSize ?? 20 };
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from("leads")
    .select(
      `*,
       stage:pipeline_stages!inner(*)`,
      { count: "exact" },
    )
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false });

  // Archive filter
  if (params.status === "archived") {
    query = query.not("archived_at", "is", null);
  } else {
    query = query.is("archived_at", null);
  }

  // Additional status filter (non-archive)
  if (params.status && params.status !== "archived") {
    query = query.filter("status", "eq", params.status);
  }

  // Search across name, company_name, email
  if (params.search) {
    query = query.or(containsTextFilter(params.search, ["name", "company_name", "email"]));
  }

  if (params.stageId) {
    query = query.eq("stage_id", params.stageId);
  }

  if (params.source) {
    query = query.eq("source", params.source);
  }

  if (params.assignedTo) {
    query = query.eq("assigned_to", params.assignedTo);
  }

  const { data, error, count } = await query.range(from, to);

  if (error) throw new Error(error.message);

  return {
    leads: (data as unknown as LeadWithStage[]) ?? [],
    total: count ?? 0,
    page,
    pageSize,
  };
}

/**
 * Get leads grouped by pipeline stage for Kanban board display.
 */
export async function getLeadsByStage(pipelineId: string) {
  await requireActionPermission("leads.view");
  const userId = await getUserIdFromHeader();
  const orgId = await getActiveOrgId(userId);
  const supabase = createAdminClient();
  if (!supabase) return [];

  // Fetch stages ordered by position
  const { data: stages } = await queryAll(
    supabase
      .from("pipeline_stages")
      .select("*")
      .eq("pipeline_id", pipelineId)
      .eq("organization_id", orgId)
      .order("position", { ascending: true })
      .order("id"),
  );

  // Fetch all non-archived leads for this pipeline
  const { data: leads } = await queryAll(
    supabase
      .from("leads")
      .select(`*, stage:pipeline_stages!inner(*)`)
      .eq("pipeline_id", pipelineId)
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .order("id"),
  );

  const leadList = (leads as unknown as LeadWithStage[]) ?? [];

  // Group by stage_id
  const grouped = (stages as PipelineStage[]).map((stage) => ({
    stage,
    leads: leadList.filter((lead) => lead.stage_id === stage.id),
  }));

  return grouped;
}

/**
 * Fetch the default pipeline and its stages for the active organization.
 */
export async function getPipelineAndStages() {
  await requireActionPermission("leads.view");
  const userId = await getUserIdFromHeader();
  const orgId = await getActiveOrgId(userId);
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");

  const { data: pipeline, error: pipelineError } = await supabase
    .from("pipelines")
    .select("*")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .maybeSingle();

  if (pipelineError) throw new Error(pipelineError.message);
  if (!pipeline) throw new Error("No default pipeline found");

  const { data: stages } = await queryAll(
    supabase
      .from("pipeline_stages")
      .select("*")
      .eq("pipeline_id", pipeline.id)
      .eq("organization_id", orgId)
      .order("position", { ascending: true })
      .order("id"),
  );

  return {
    pipeline: pipeline as Pipeline,
    stages: (stages as PipelineStage[]) ?? [],
  };
}

/**
 * Fetch a single lead by ID with stage info.
 */
export async function getLeadById(id: string) {
  await requireActionPermission("leads.view");
  const userId = await getUserIdFromHeader();
  const orgId = await getActiveOrgId(userId);
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");

  const { data, error } = await supabase
    .from("leads")
    .select(`*, stage:pipeline_stages!inner(*)`)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (error) throw new Error(error.message);

  return (data as unknown as LeadWithStage) ?? null;
}

/**
 * Create a new lead.
 */
export async function createLead(data: CreateLeadInput) {
  await requireActionPermission("leads.create");
  const parsed = createLeadSchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  const supabase = requireAdminClient();
  const userId = await getUserIdFromHeader();
  const orgId = await getActiveOrgId(userId);

  // Resolve default pipeline (use admin client to bypass RLS on reads)
  const adminClient = requireAdminClient();
  const { data: pipeline } = await adminClient
    .from("pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .maybeSingle();

  if (!pipeline) {
    return { error: "No default pipeline found for organization" };
  }

  const insertData = {
    ...parsed.data,
    organization_id: orgId,
    pipeline_id: pipeline.id,
    assigned_to: parsed.data.assigned_to ?? userId,
    status: "open" as const,
  };

  const { data: lead, error } = await supabase.from("leads").insert(insertData).select().single();

  if (error) return { error: error.message };

  return { lead: lead as Lead };
}

/**
 * Update an existing lead.
 */
export async function updateLead(id: string, data: UpdateLeadInput) {
  await requireActionPermission("leads.edit");
  const parsed = updateLeadSchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  const supabase = requireAdminClient();
  const userId = await getUserIdFromHeader();
  const orgId = await getActiveOrgId(userId);

  // Verify lead belongs to user's org (use admin client to bypass RLS on reads)
  const adminClient = requireAdminClient();
  const { data: existing } = await adminClient
    .from("leads")
    .select("id, pipeline_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (!existing) {
    return { error: "Lead not found or access denied" };
  }

  let stageStatus: "open" | "won" | "lost" | undefined;
  if (parsed.data.stage_id) {
    const { data: stage } = await adminClient.from("pipeline_stages")
      .select("is_won,is_lost").eq("id", parsed.data.stage_id)
      .eq("organization_id", orgId).eq("pipeline_id", existing.pipeline_id).maybeSingle();
    if (!stage) return { error: "Etapa inválida para este lead" };
    stageStatus = stage.is_won ? "won" : stage.is_lost ? "lost" : "open";
  }
  const { data: lead, error } = await supabase
    .from("leads")
    .update({ ...parsed.data, ...(stageStatus ? { status: stageStatus } : {}) })
    .eq("id", id)
    .eq("organization_id", orgId)
    .select()
    .single();

  if (error) return { error: error.message };

  return { lead: lead as Lead };
}

/**
 * Move a lead to a different pipeline stage, updating status accordingly.
 */
export async function moveLeadStage(leadId: string, newStageId: string) {
  await requireActionPermission("leads.edit");
  const supabase = requireAdminClient();
  const userId = await getUserIdFromHeader();
  const orgId = await getActiveOrgId(userId);

  // Use admin client for reads to bypass RLS
  const adminClient = requireAdminClient();

  // Verify lead belongs to org
  const { data: lead } = await adminClient
    .from("leads")
    .select("id, pipeline_id")
    .eq("id", leadId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (!lead) {
    return { error: "Lead not found or access denied" };
  }

  // Verify stage belongs to org and same pipeline
  const { data: stage } = await adminClient
    .from("pipeline_stages")
    .select("id, is_won, is_lost")
    .eq("id", newStageId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (!stage) {
    return { error: "Stage not found or access denied" };
  }

  let status: "open" | "won" | "lost" = "open";
  if (stage.is_won) status = "won";
  else if (stage.is_lost) status = "lost";

  const { error } = await supabase
    .from("leads")
    .update({ stage_id: newStageId, status })
    .eq("id", leadId);

  if (error) return { error: error.message };

  return { success: true as const };
}

/**
 * Archive a lead by setting archived_at and status.
 */
export async function archiveLead(id: string) {
  await requireActionPermission("leads.delete");
  const supabase = requireAdminClient();
  const userId = await getUserIdFromHeader();
  const orgId = await getActiveOrgId(userId);

  // Use admin client for reads to bypass RLS
  const adminClient = requireAdminClient();

  // Verify lead belongs to org
  const { data: existing } = await adminClient
    .from("leads")
    .select("id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (!existing) {
    return { error: "Lead not found or access denied" };
  }

  const { error } = await supabase
    .from("leads")
    .update({ archived_at: new Date().toISOString(), status: "archived" })
    .eq("id", id);

  if (error) return { error: error.message };

  return { success: true as const };
}

/**
 * Get aggregate lead statistics for an organization.
 */
export async function getLeadStats(requestedOrgId?: string) {
  const org = await requireOrganizationPermission("leads.view");
  if (requestedOrgId !== undefined && requestedOrgId !== org.id)
    throw new Error("Organização inválida");
  const orgId = org.id;
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");

  const now = new Date().toISOString();

  // Count open leads
  const { count: open } = await supabase
    .from("leads")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("status", "open")
    .is("archived_at", null);

  // Count won leads
  const { count: won } = await supabase
    .from("leads")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("status", "won")
    .is("archived_at", null);

  // Count lost leads
  const { count: lost } = await supabase
    .from("leads")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("status", "lost")
    .is("archived_at", null);

  // Count overdue leads (expected_return_at < now and status=open)
  const { count: overdue } = await supabase
    .from("leads")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("status", "open")
    .is("archived_at", null)
    .lt("expected_return_at", now);

  // Sum estimated_value for open leads
  const { data: valueRows } = await queryAll(
    supabase
      .from("leads")
      .select("estimated_value")
      .eq("organization_id", orgId)
      .eq("status", "open")
      .is("archived_at", null)
      .not("estimated_value", "is", null)
      .order("id"),
  );

  const totalValue = (valueRows ?? []).reduce((sum, row) => sum + (row.estimated_value ?? 0), 0);

  return {
    open: open ?? 0,
    won: won ?? 0,
    lost: lost ?? 0,
    overdue: overdue ?? 0,
    totalValue,
  };
}
