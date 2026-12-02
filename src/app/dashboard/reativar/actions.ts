"use server";
import { queryAll } from "@/lib/query-all";
import { tenantRpc } from "@/lib/tenant-rpc";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import {
  createReactivationCampaignSchema,
  updateReactivationCampaignSchema,
} from "../fidelidade/schemas";
import type {
  ReactivationCampaign,
  ReactivationRecipient,
  InactiveCustomer,
  CreateReactivationCampaignInput,
  UpdateReactivationCampaignInput,
} from "@/types/loyalty";

async function getOrg() {
  const result = await getOrgFromHeader();
  if (!result) return null;
  return result.org;
}

// =============================================================================
// REACTIVATION CAMPAIGNS
// =============================================================================

export async function getReactivationCampaigns(): Promise<ReactivationCampaign[]> {
  await requireActionPermission("loyalty.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("reactivation_campaigns")
      .select("*")
      .eq("organization_id", org.id)
      .order("created_at", { ascending: false })
      .order("id"),
  );

  return (data ?? []) as ReactivationCampaign[];
}

export async function createReactivationCampaign(
  input: CreateReactivationCampaignInput,
): Promise<string> {
  await requireActionPermission("loyalty.manage");
  const parsed = createReactivationCampaignSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  // Buscar membership do usuário (admin client para evitar RLS 42501)
  const admin = requireAdminClient();
  const { data: membership } = await admin
    .from("memberships")
    .select("id")
    .eq("organization_id", org.id)
    .eq("user_id", userId)
    .single();

  const { data, error } = await supabase
    .from("reactivation_campaigns")
    .insert({
      organization_id: org.id,
      name: parsed.name,
      description: parsed.description ?? null,
      campaign_type: parsed.campaign_type,
      inactive_days_threshold: parsed.inactive_days_threshold,
      message_template: parsed.message_template,
      channel: parsed.channel,
      scheduled_at: parsed.scheduled_at ?? null,
      status: parsed.scheduled_at ? "scheduled" : "draft",
      created_by: membership?.id ?? null,
    })
    .select("id")
    .single();

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "reactivation_campaign_created",
    p_module: "reactivation",
    p_resource_type: "reactivation_campaign",
    p_resource_id: data.id,
    p_metadata: { name: parsed.name, type: parsed.campaign_type },
  });

  return data.id;
}

export async function updateReactivationCampaign(
  campaignId: string,
  input: UpdateReactivationCampaignInput,
): Promise<void> {
  await requireActionPermission("loyalty.manage");
  const parsed = updateReactivationCampaignSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { error } = await supabase
    .from("reactivation_campaigns")
    .update(parsed)
    .eq("id", campaignId)
    .eq("organization_id", org.id);

  if (error) throw error;
}

export async function deleteReactivationCampaign(campaignId: string): Promise<void> {
  await requireActionPermission("loyalty.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { error } = await supabase
    .from("reactivation_campaigns")
    .delete()
    .eq("id", campaignId)
    .eq("organization_id", org.id);

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "reactivation_campaign_deleted",
    p_module: "reactivation",
    p_resource_type: "reactivation_campaign",
    p_resource_id: campaignId,
    p_metadata: {},
  });
}

// =============================================================================
// INACTIVE CUSTOMERS
// =============================================================================

export async function getInactiveCustomers(inactiveDays: number = 30): Promise<InactiveCustomer[]> {
  await requireActionPermission("loyalty.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await tenantRpc("get_inactive_customers", {
    p_org_id: org.id,
    p_inactive_days: inactiveDays,
  });

  if (error) throw error;

  return (data ?? []).map((row: import("@/types/loyalty").InactiveCustomer) => ({
    customer_id: row.customer_id,
    full_name: row.full_name,
    phone: row.phone,
    email: row.email,
    last_visit_at: row.last_visit_at,
    days_inactive: Number(row.days_inactive ?? 0),
    total_visits: Number(row.total_visits ?? 0),
    total_spent: Number(row.total_spent ?? 0),
  }));
}

// =============================================================================
// CAMPAIGN RECIPIENTS
// =============================================================================

export async function getCampaignRecipients(campaignId: string): Promise<ReactivationRecipient[]> {
  await requireActionPermission("loyalty.view");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("reactivation_recipients")
      .select(
        `
      *,
      customer:customer_profile_id(full_name:name)
    `,
      )
      .eq("campaign_id", campaignId)
      .eq("organization_id", org.id)
      .order("created_at", { ascending: false })
      .order("id"),
  );

  return (data ?? []).map((row) => ({
    ...row,
    customer_name: row.customer?.full_name ?? null,
  })) as ReactivationRecipient[];
}

export async function populateCampaignRecipients(campaignId: string): Promise<number> {
  await requireActionPermission("loyalty.manage");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();
  const { data, error } = await tenantRpc("populate_reactivation_campaign", {
    p_org_id: org.id,
    p_user_id: userId,
    p_reactivation_campaign_id: campaignId,
  });
  if (error) throw new Error(error.code === "P0001" ? error.message : "Não foi possível carregar os destinatários");
  return Number(data ?? 0);
}
