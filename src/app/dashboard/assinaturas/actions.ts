"use server";
import { queryAll } from "@/lib/query-all";
import { databaseJson } from "@/lib/database-json";
import type { TableUpdate } from "@/types/database";

import { tenantRpc } from "@/lib/tenant-rpc";

import { firstRelation } from "@/lib/relations";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import {
  createSubscriptionPlanSchema,
  updateSubscriptionPlanSchema,
  createClientSubscriptionSchema,
  updateClientSubscriptionSchema,
} from "./schemas";
import type {
  SubscriptionPlan,
  ClientSubscription,
  SubscriptionHistoryEntry,
  SubscriptionSummary,
  RenewalResult,
  ExpiringSubscription,
  CreateSubscriptionPlanInput,
  UpdateSubscriptionPlanInput,
  CreateClientSubscriptionInput,
  UpdateClientSubscriptionInput,
} from "@/types/subscription";

async function getOrg() {
  const result = await getOrgFromHeader();
  if (!result) return null;
  return result.org;
}

// =============================================================================
// SUBSCRIPTION PLANS
// =============================================================================

export async function getSubscriptionPlans(): Promise<SubscriptionPlan[]> {
  await requireActionPermission("client_subscriptions.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("subscription_plans")
      .select("*")
      .eq("organization_id", org.id)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true })
      .order("id"),
  );

  return (data ?? []) as SubscriptionPlan[];
}

export async function getActiveSubscriptionPlans(): Promise<SubscriptionPlan[]> {
  await requireActionPermission("client_subscriptions.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("subscription_plans")
      .select("*")
      .eq("organization_id", org.id)
      .eq("is_active", true)
      .order("display_order", { ascending: true })
      .order("id"),
  );

  return (data ?? []) as SubscriptionPlan[];
}

export async function createSubscriptionPlan(input: CreateSubscriptionPlanInput): Promise<string> {
  await requireActionPermission("client_subscriptions.manage");
  const parsed = createSubscriptionPlanSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { data, error } = await supabase
    .from("subscription_plans")
    .insert({
      organization_id: org.id,
      name: parsed.name,
      description: parsed.description ?? null,
      price: parsed.price,
      billing_cycle: parsed.billing_cycle,
      trial_days: parsed.trial_days,
      max_services_per_month: parsed.max_services_per_month ?? null,
      included_services: parsed.included_services ?? [],
      discount_percentage: parsed.discount_percentage,
      priority_booking: parsed.priority_booking,
      is_active: parsed.is_active,
      display_order: parsed.display_order,
    })
    .select("id")
    .single();

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "subscription_plan_created",
    p_module: "subscriptions",
    p_resource_type: "subscription_plan",
    p_resource_id: data.id,
    p_metadata: { name: parsed.name, price: parsed.price },
  });

  return data.id;
}

export async function updateSubscriptionPlan(
  planId: string,
  input: UpdateSubscriptionPlanInput,
): Promise<void> {
  await requireActionPermission("client_subscriptions.manage");
  const parsed = updateSubscriptionPlanSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { error } = await supabase
    .from("subscription_plans")
    .update(parsed)
    .eq("id", planId)
    .eq("organization_id", org.id);

  if (error) throw error;
}

export async function deleteSubscriptionPlan(planId: string): Promise<void> {
  await requireActionPermission("client_subscriptions.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  // Verificar se há assinaturas ativas neste plano
  const { count } = await supabase
    .from("client_subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("subscription_plan_id", planId)
    .in("status", ["active", "trial"]);

  if ((count ?? 0) > 0) {
    throw new Error("Não é possível excluir um plano com assinaturas ativas. Desative-o primeiro.");
  }

  const { error } = await supabase
    .from("subscription_plans")
    .delete()
    .eq("id", planId)
    .eq("organization_id", org.id);

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "subscription_plan_deleted",
    p_module: "subscriptions",
    p_resource_type: "subscription_plan",
    p_resource_id: planId,
    p_metadata: {},
  });
}

// =============================================================================
// CLIENT SUBSCRIPTIONS
// =============================================================================

export async function getClientSubscriptions(filters?: {
  status?: string;
  customer_id?: string;
}): Promise<ClientSubscription[]> {
  await requireActionPermission("client_subscriptions.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("client_subscriptions")
    .select(
      `
      *,
      customer:customer_profile_id(full_name, phone),
      plan:subscription_plan_id(name, price, billing_cycle, max_services_per_month)
    `,
    )
    .eq("organization_id", org.id)
    .order("created_at", { ascending: false });

  if (filters?.status && filters.status !== "all") {
    query = query.filter("status", "eq", filters.status);
  }
  if (filters?.customer_id) {
    query = query.eq("customer_profile_id", filters.customer_id);
  }

  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;

  return (data ?? []).map((row) => ({
    ...row,
    customer_name: row.customer?.full_name ?? null,
    customer_phone: row.customer?.phone ?? null,
    plan_name: row.plan?.name ?? null,
    plan_price: row.plan?.price ?? null,
    plan_billing_cycle: row.plan?.billing_cycle ?? null,
    plan_max_services: row.plan?.max_services_per_month ?? null,
  })) as ClientSubscription[];
}

export async function createClientSubscription(
  input: CreateClientSubscriptionInput,
): Promise<string> {
  await requireActionPermission("client_subscriptions.manage");
  const parsed = createClientSubscriptionSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  // Buscar dados do plano
  const { data: plan } = await supabase
    .from("subscription_plans")
    .select("price, billing_cycle, trial_days")
    .eq("id", parsed.subscription_plan_id)
    .eq("organization_id", org.id)
    .single();

  if (!plan) throw new Error("Plano não encontrado");

  // Calcular período
  const startDate = parsed.start_date ? new Date(parsed.start_date) : new Date();

  let endDate: Date;
  if ((plan.trial_days ?? 0) > 0) {
    endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + (plan.trial_days ?? 0));
  } else {
    endDate = new Date(startDate);
    switch (plan.billing_cycle) {
      case "quarterly":
        endDate.setMonth(endDate.getMonth() + 3);
        break;
      case "annual":
        endDate.setFullYear(endDate.getFullYear() + 1);
        break;
      default:
        endDate.setMonth(endDate.getMonth() + 1);
    }
    endDate.setDate(endDate.getDate() - 1);
  }

  const status = (plan.trial_days ?? 0) > 0 ? "trial" : "active";

  const { data, error } = await supabase
    .from("client_subscriptions")
    .insert({
      organization_id: org.id,
      customer_profile_id: parsed.customer_profile_id,
      subscription_plan_id: parsed.subscription_plan_id,
      status,
      current_period_start: startDate.toISOString().slice(0, 10),
      current_period_end: endDate.toISOString().slice(0, 10),
      services_used_this_period: 0,
      auto_renew: parsed.auto_renew,
      payment_method: parsed.payment_method ?? null,
      next_billing_date: endDate.toISOString().slice(0, 10),
      notes: parsed.notes ?? null,
    })
    .select("id")
    .single();

  if (error) throw error;

  // Registrar no histórico
  const { data: membership } = await supabase
    .from("memberships")
    .select("id")
    .eq("organization_id", org.id)
    .eq("user_id", userId)
    .single();

  await supabase.from("subscription_history").insert({
    organization_id: org.id,
    client_subscription_id: data.id,
    event_type: "created",
    amount: plan.price,
    payment_method: parsed.payment_method ?? null,
    period_start: startDate.toISOString().slice(0, 10),
    period_end: endDate.toISOString().slice(0, 10),
    notes: (plan.trial_days ?? 0) > 0 ? `Trial de ${plan.trial_days ?? 0} dias` : null,
    created_by: membership?.id ?? null,
  });

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "client_subscription_created",
    p_module: "subscriptions",
    p_resource_type: "client_subscription",
    p_resource_id: data.id,
    p_metadata: {
      customer_id: parsed.customer_profile_id,
      plan_id: parsed.subscription_plan_id,
    },
  });

  return data.id;
}

export async function updateClientSubscription(
  subscriptionId: string,
  input: UpdateClientSubscriptionInput,
): Promise<void> {
  await requireActionPermission("client_subscriptions.manage");
  const parsed = updateClientSubscriptionSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const updates: TableUpdate<"client_subscriptions"> = { ...parsed };
  if (parsed.status === "cancelled") {
    updates.cancelled_at = new Date().toISOString();
  }

  const { error } = await supabase
    .from("client_subscriptions")
    .update(updates)
    .eq("id", subscriptionId)
    .eq("organization_id", org.id);

  if (error) throw error;

  // Registrar evento no histórico
  let eventType: import("@/types/database").TableRow<"subscription_history">["event_type"] =
    "plan_changed";
  if (parsed.status === "paused") eventType = "paused";
  else if (parsed.status === "active") eventType = "resumed";
  else if (parsed.status === "cancelled") eventType = "cancelled";

  const { data: membership } = await supabase
    .from("memberships")
    .select("id")
    .eq("organization_id", org.id)
    .eq("user_id", userId)
    .single();

  await supabase.from("subscription_history").insert({
    organization_id: org.id,
    client_subscription_id: subscriptionId,
    event_type: eventType,
    notes: parsed.cancellation_reason ?? parsed.notes ?? null,
    created_by: membership?.id ?? null,
  });

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "client_subscription_updated",
    p_module: "subscriptions",
    p_resource_type: "client_subscription",
    p_resource_id: subscriptionId,
    p_metadata: { fields: Object.keys(parsed) },
  });
}

// =============================================================================
// RENEWALS
// =============================================================================

export async function processRenewals(): Promise<RenewalResult> {
  await requireActionPermission("client_subscriptions.manage");
  requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { data, error } = await tenantRpc("process_subscription_renewals", { p_org_id: org.id });

  if (error) throw error;

  const row = Array.isArray(data) ? data[0] : data;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "subscription_renewals_processed",
    p_module: "subscriptions",
    p_resource_type: "client_subscription",
    p_resource_id: null,
    p_metadata: {
      renewed: row?.renewed_count ?? 0,
      expired: row?.expired_count ?? 0,
    },
  });

  return {
    renewed_count: Number(row?.renewed_count ?? 0),
    expired_count: Number(row?.expired_count ?? 0),
  };
}

// =============================================================================
// HISTORY & SUMMARY
// =============================================================================

export async function getSubscriptionHistory(
  subscriptionId: string,
): Promise<SubscriptionHistoryEntry[]> {
  await requireActionPermission("client_subscriptions.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("subscription_history")
      .select(
        `
      *,
      creator:created_by(profiles(full_name))
    `,
      )
      .eq("organization_id", org.id)
      .eq("client_subscription_id", subscriptionId)
      .order("created_at", { ascending: false })
      .order("id"),
  );

  return (data ?? []).map((row) => ({
    ...row,
    created_by_name: row.creator?.profiles?.full_name ?? null,
  })) as SubscriptionHistoryEntry[];
}

export async function getSubscriptionSummary(): Promise<SubscriptionSummary> {
  await requireActionPermission("client_subscriptions.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await tenantRpc("get_subscription_summary", {
    p_org_id: org.id,
  });

  if (error) throw error;

  const row = Array.isArray(data) ? data[0] : data;

  return {
    total_active: Number(row?.total_active ?? 0),
    total_paused: Number(row?.total_paused ?? 0),
    total_cancelled: Number(row?.total_cancelled ?? 0),
    monthly_revenue: Number(row?.monthly_revenue ?? 0),
    upcoming_renewals_7d: Number(row?.upcoming_renewals_7d ?? 0),
    avg_services_used: Number(row?.avg_services_used ?? 0),
  };
}

// =============================================================================
// PLAN BENEFITS — CRUD de benefícios por plano
// =============================================================================

export async function getPlanBenefits(planId: string) {
  await requireActionPermission("client_subscriptions.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("subscription_plan_benefits")
      .select("id, benefit_type, benefit_value, description, is_active")
      .eq("subscription_plan_id", planId)
      .eq("organization_id", org.id)
      .order("created_at", { ascending: true })
      .order("id"),
  );

  return (data ?? []).map((row) => ({
    ...row,
    benefit_value: row.benefit_value ?? {},
  }));
}

export async function upsertPlanBenefit(input: {
  plan_id: string;
  benefit_type: "service" | "product_discount" | "free_product" | "priority_booking" | "custom";
  benefit_value: Record<string, unknown>;
  description?: string | null;
}): Promise<{ success: true }> {
  await requireActionPermission("client_subscriptions.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { error } = await supabase.from("subscription_plan_benefits").upsert(
    {
      organization_id: org.id,
      subscription_plan_id: input.plan_id,
      benefit_type: input.benefit_type,
      benefit_value: databaseJson(input.benefit_value),
      description: input.description ?? null,
    },
    { onConflict: "subscription_plan_id,benefit_type" },
  );

  if (error) throw error;
  return { success: true };
}

export async function deletePlanBenefit(benefitId: string): Promise<{ success: true }> {
  await requireActionPermission("client_subscriptions.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { error } = await supabase
    .from("subscription_plan_benefits")
    .delete()
    .eq("id", benefitId)
    .eq("organization_id", org.id);

  if (error) throw error;
  return { success: true };
}

// =============================================================================
// SERVICE USAGE — Registro e consulta de serviços usados
// =============================================================================

export async function getSubscriptionServiceUsage(subscriptionId: string): Promise<
  {
    id: string;
    service_name: string;
    used_at: string;
    calendar_event_id: string | null;
  }[]
> {
  await requireActionPermission("client_subscriptions.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("subscription_service_usage")
      .select("id, service_name, used_at, calendar_event_id")
      .eq("client_subscription_id", subscriptionId)
      .eq("organization_id", org.id)
      .order("used_at", { ascending: false })
      .order("id"),
  );

  return data ?? [];
}

export async function getSubscriptionUsageSummary(subscriptionId: string): Promise<{
  services_used: number;
  max_services: number | null;
  usage_percentage: number | null;
  remaining_services: number | null;
  period_start: string;
  period_end: string;
} | null> {
  await requireActionPermission("client_subscriptions.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await supabase
    .from("v_subscription_usage_summary")
    .select("*")
    .eq("client_subscription_id", subscriptionId)
    .eq("organization_id", org.id)
    .maybeSingle();

  if (error) {
    if (error.code === "42P01") return null;
    throw error;
  }

  if (!data || !data.current_period_start || !data.current_period_end) return null;

  return {
    services_used: Number(data.services_used_this_period ?? 0),
    max_services: data.max_services_per_month,
    usage_percentage: data.usage_percentage ? Number(data.usage_percentage) : null,
    remaining_services: data.remaining_services,
    period_start: data.current_period_start,
    period_end: data.current_period_end,
  };
}

// =============================================================================
// ENHANCED RENEWALS — Processar renovações com geração de recebíveis
// =============================================================================

export async function processEnhancedRenewals(): Promise<{
  renewed_count: number;
  expired_count: number;
  receivables_created: number;
}> {
  await requireActionPermission("client_subscriptions.manage");
  requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { data, error } = await tenantRpc("process_subscription_renewals_enhanced", {
    p_org_id: org.id,
  });

  if (error) {
    // Fallback para RPC antiga se a nova não existir
    if (error.message?.includes("does not exist")) {
      const fallback = await processRenewals();
      return {
        renewed_count: fallback.renewed_count,
        expired_count: fallback.expired_count,
        receivables_created: 0,
      };
    }
    throw error;
  }

  const row = Array.isArray(data) ? data[0] : data;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "subscription_renewals_processed_enhanced",
    p_module: "subscriptions",
    p_resource_type: "client_subscription",
    p_resource_id: null,
    p_metadata: {
      renewed: row?.renewed_count ?? 0,
      expired: row?.expired_count ?? 0,
      receivables: row?.receivables_created ?? 0,
    },
  });

  return {
    renewed_count: Number(row?.renewed_count ?? 0),
    expired_count: Number(row?.expired_count ?? 0),
    receivables_created: Number(row?.receivables_created ?? 0),
  };
}

// =============================================================================
// MANUAL RECEIVABLE — Gerar recebível para assinatura específica
// =============================================================================

export async function generateSubscriptionReceivable(
  subscriptionId: string,
): Promise<{ success: true; receivable_id: string }> {
  await requireActionPermission("client_subscriptions.manage");
  requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await tenantRpc("generate_subscription_receivable", {
    p_subscription_id: subscriptionId,
  });

  if (error) throw error;

  return { success: true, receivable_id: data };
}

// =============================================================================
// EXPIRING SUBSCRIPTIONS — Alertas de vencimento (3 dias)
// =============================================================================

export async function getExpiringSubscriptions(
  daysThreshold: number = 3,
): Promise<ExpiringSubscription[]> {
  await requireActionPermission("client_subscriptions.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  // Calcular data limite (hoje + N dias)
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const thresholdDate = new Date(today);
  thresholdDate.setDate(thresholdDate.getDate() + daysThreshold);

  const todayStr = today.toISOString().slice(0, 10);
  const thresholdStr = thresholdDate.toISOString().slice(0, 10);

  const { data } = await queryAll(
    supabase
      .from("client_subscriptions")
      .select(
        `
      id,
      current_period_end,
      auto_renew,
      customer:customer_profile_id(full_name),
      plan:subscription_plan_id(name, price)
    `,
      )
      .eq("organization_id", org.id)
      .in("status", ["active", "trial"])
      .gte("current_period_end", todayStr)
      .lte("current_period_end", thresholdStr)
      .order("current_period_end", { ascending: true })
      .order("id"),
  );

  return (data ?? []).map((row) => {
    const endDate = new Date(row.current_period_end);
    endDate.setHours(0, 0, 0, 0);
    const diffMs = endDate.getTime() - today.getTime();
    const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));

    return {
      id: row.id,
      customer_name: firstRelation(row.customer)?.full_name ?? null,
      plan_name: firstRelation(row.plan)?.name ?? null,
      plan_price: firstRelation(row.plan)?.price ?? null,
      current_period_end: row.current_period_end,
      days_remaining: daysRemaining,
      auto_renew: row.auto_renew,
    };
  }) as ExpiringSubscription[];
}
