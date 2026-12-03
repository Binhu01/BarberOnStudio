"use server";
import { queryAll } from "@/lib/query-all";
import { tenantRpc } from "@/lib/tenant-rpc";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import {
  createLoyaltyProgramSchema,
  updateLoyaltyProgramSchema,
  createLoyaltyCardSchema,
  addPointsSchema,
  redeemPointsSchema,
} from "./schemas";
import type {
  LoyaltyProgram,
  LoyaltyCard,
  LoyaltyTransaction,
  LoyaltySummary,
  CreateLoyaltyProgramInput,
  UpdateLoyaltyProgramInput,
  CreateLoyaltyCardInput,
  AddPointsInput,
  RedeemPointsInput,
} from "@/types/loyalty";

async function getOrg() {
  const result = await getOrgFromHeader();
  if (!result) return null;
  return result.org;
}

// =============================================================================
// LOYALTY PROGRAMS
// =============================================================================

export async function getLoyaltyPrograms(): Promise<LoyaltyProgram[]> {
  await requireActionPermission("loyalty.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("loyalty_programs")
      .select("*")
      .eq("organization_id", org.id)
      .order("created_at", { ascending: false })
      .order("id"),
  );

  return (data ?? []) as LoyaltyProgram[];
}

export async function createLoyaltyProgram(input: CreateLoyaltyProgramInput): Promise<string> {
  await requireActionPermission("loyalty.manage");
  const parsed = createLoyaltyProgramSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { data, error } = await supabase
    .from("loyalty_programs")
    .insert({
      organization_id: org.id,
      name: parsed.name,
      description: parsed.description ?? null,
      points_per_real: parsed.points_per_real,
      points_per_visit: parsed.points_per_visit,
      redemption_threshold: parsed.redemption_threshold,
      reward_type: parsed.reward_type,
      reward_value: parsed.reward_value,
      reward_service_id: parsed.reward_service_id ?? null,
      expiry_days: parsed.expiry_days ?? null,
      is_active: parsed.is_active,
    })
    .select("id")
    .single();

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "loyalty_program_created",
    p_module: "loyalty",
    p_resource_type: "loyalty_program",
    p_resource_id: data.id,
    p_metadata: { name: parsed.name },
  });

  return data.id;
}

export async function updateLoyaltyProgram(
  programId: string,
  input: UpdateLoyaltyProgramInput,
): Promise<void> {
  await requireActionPermission("loyalty.manage");
  const parsed = updateLoyaltyProgramSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { error } = await supabase
    .from("loyalty_programs")
    .update(parsed)
    .eq("id", programId)
    .eq("organization_id", org.id);

  if (error) throw error;
}

export async function deleteLoyaltyProgram(programId: string): Promise<void> {
  await requireActionPermission("loyalty.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { count } = await supabase
    .from("loyalty_cards")
    .select("id", { count: "exact", head: true })
    .eq("loyalty_program_id", programId)
    .eq("organization_id", org.id)
    .eq("card_status", "active");

  if ((count ?? 0) > 0) {
    throw new Error("Não é possível excluir um programa com cartões ativos. Desative-o primeiro.");
  }

  const { error } = await supabase
    .from("loyalty_programs")
    .delete()
    .eq("id", programId)
    .eq("organization_id", org.id);

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "loyalty_program_deleted",
    p_module: "loyalty",
    p_resource_type: "loyalty_program",
    p_resource_id: programId,
    p_metadata: {},
  });
}

// =============================================================================
// LOYALTY CARDS
// =============================================================================

export async function getLoyaltyCards(filters?: {
  status?: string;
  customer_id?: string;
}): Promise<LoyaltyCard[]> {
  await requireActionPermission("loyalty.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("loyalty_cards")
    .select(
      `
      *,
      customer:customer_profile_id(full_name:name),
      program:loyalty_program_id(name, redemption_threshold)
    `,
    )
    .eq("organization_id", org.id)
    .order("updated_at", { ascending: false });

  if (filters?.status && filters.status !== "all") {
    query = query.filter("card_status", "eq", filters.status);
  }
  if (filters?.customer_id) {
    query = query.eq("customer_profile_id", filters.customer_id);
  }

  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;

  return (data ?? []).map((row) => ({
    ...row,
    customer_name: row.customer?.full_name ?? null,
    program_name: row.program?.name ?? null,
    redemption_threshold: row.program?.redemption_threshold ?? null,
  })) as LoyaltyCard[];
}

export async function createLoyaltyCard(input: CreateLoyaltyCardInput): Promise<string> {
  await requireActionPermission("loyalty.manage");
  const parsed = createLoyaltyCardSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { data, error } = await supabase
    .from("loyalty_cards")
    .insert({
      organization_id: org.id,
      customer_profile_id: parsed.customer_profile_id,
      loyalty_program_id: parsed.loyalty_program_id,
      notes: parsed.notes ?? null,
    })
    .select("id")
    .single();

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "loyalty_card_created",
    p_module: "loyalty",
    p_resource_type: "loyalty_card",
    p_resource_id: data.id,
    p_metadata: { customer_id: parsed.customer_profile_id },
  });

  return data.id;
}

export async function addLoyaltyPoints(input: AddPointsInput): Promise<void> {
  await requireActionPermission("loyalty.manage");
  const parsed = addPointsSchema.parse(input);
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { error } = await tenantRpc("mutate_loyalty_points", {
    p_org_id: org.id,
    p_user_id: userId,
    p_card_id: parsed.card_id,
    p_request_id: parsed.request_id,
    p_kind: "add",
    p_points: parsed.points,
    p_description: parsed.description ?? null,
    p_reference_id: parsed.reference_id ?? null,
    p_reference_type: parsed.reference_type,
  });

  if (error) throw new Error(error.code === "P0001" ? error.message : "Não foi possível adicionar pontos");
}

export async function redeemLoyaltyPoints(input: RedeemPointsInput) {
  await requireActionPermission("loyalty.manage");
  const parsed = redeemPointsSchema.parse(input);
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { error } = await tenantRpc("mutate_loyalty_points", {
    p_org_id: org.id,
    p_user_id: userId,
    p_card_id: parsed.card_id,
    p_request_id: parsed.request_id,
    p_kind: "redeem",
    p_points: parsed.points,
    p_description: parsed.description ?? null,
    p_reference_id: null,
    p_reference_type: "manual",
  });

  if (error) return { error: error.code === "P0001" && error.message === "Saldo insuficiente" ? "Saldo insuficiente" : "Não foi possível resgatar pontos." };
  return { success: true };
}

export async function getLoyaltyTransactions(cardId: string): Promise<LoyaltyTransaction[]> {
  await requireActionPermission("loyalty.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await supabase
    .from("loyalty_transactions")
    .select(
      `
      *,
      creator:created_by(profiles(full_name))
    `,
    )
    .eq("organization_id", org.id)
    .eq("loyalty_card_id", cardId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) throw error;

  return (data ?? []).map((row) => ({
    ...row,
    created_by_name: row.creator?.profiles?.full_name ?? null,
  })) as LoyaltyTransaction[];
}

export async function getLoyaltySummary(): Promise<LoyaltySummary> {
  await requireActionPermission("loyalty.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await tenantRpc("get_loyalty_summary", {
    p_org_id: org.id,
  });

  if (error) throw error;

  const row = Array.isArray(data) ? data[0] : data;

  return {
    total_programs: Number(row?.total_programs ?? 0),
    active_cards: Number(row?.active_cards ?? 0),
    total_points_issued: Number(row?.total_points_issued ?? 0),
    avg_points_per_card: Number(row?.avg_points_per_card ?? 0),
    redemptions_this_month: Number(row?.redemptions_this_month ?? 0),
  };
}
