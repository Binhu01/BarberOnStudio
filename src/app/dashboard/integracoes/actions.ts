"use server";
import { queryAll } from "@/lib/query-all";
import { tenantRpc } from "@/lib/tenant-rpc";
import { encryptIntegrationConfig } from "@/lib/security/integration-config";

import { requirePermission as requireActionPermission } from "@/lib/permissions";
import { requireFeatureAccess } from "@/lib/billing/feature-access";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { integrationConnectionSchema } from "./schemas";
import type { IntegrationConnection, WebhookEvent, DashboardKPIs } from "./schemas";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { isLocalFunctionalTest } from "@/lib/security/local-test-mode";

// Re-export types for backward compatibility
export type { IntegrationConnection, WebhookEvent, DashboardKPIs };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getOrg() {
  const result = await getOrgFromHeader();
  if (!result) return null;
  return result.org;
}

// ---------------------------------------------------------------------------
// INTEGRATION CONNECTIONS — CRUD
// ---------------------------------------------------------------------------

export async function getIntegrationConnections(): Promise<IntegrationConnection[]> {
  await requireActionPermission("integrations.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("integration_connections")
      .select("id, provider, name, status, last_sync_at, last_error, is_active, created_at")
      .eq("organization_id", org.id)
      .order("created_at", { ascending: true })
      .order("id"),
  );

  return data ?? [];
}

export async function createIntegrationConnection(
  input: z.infer<typeof integrationConnectionSchema>,
): Promise<{ id: string }> {
  await requireActionPermission("integrations.manage");
  const parsed = integrationConnectionSchema.parse(input);
  if (parsed.provider === "whatsapp_meta" || parsed.provider === "instagram")
    await requireFeatureAccess(parsed.provider === "instagram" ? "integrations.instagram" : "integrations.whatsapp");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { data, error } = await supabase
    .from("integration_connections")
    .insert({
      organization_id: org.id,
      provider: parsed.provider,
      name: parsed.name,
      config_encrypted: encryptIntegrationConfig(parsed.config),
      is_active: parsed.is_active,
      status: "pending",
      created_by: userId,
    })
    .select("id")
    .single();

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "integration_connected",
    p_module: "integrations",
    p_resource_type: "integration_connection",
    p_resource_id: data.id,
    p_metadata: { provider: parsed.provider },
  });

  revalidatePath("/dashboard/integracoes");
  return { id: data.id };
}

export async function updateIntegrationConnection(connectionId: string, input: { name: string; config?: Record<string, unknown> }) {
  await requireActionPermission("integrations.manage");
  const parsed = z.object({ name: z.string().min(1).max(200), config: z.record(z.string(), z.json()).optional() }).parse(input);
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const db = requireAdminClient();
  const { data: existing } = await db.from("integration_connections").select("provider").eq("id", connectionId).eq("organization_id", org.id).single();
  if (!existing) throw new Error("Integração não encontrada");
  if (["whatsapp_meta", "instagram"].includes(existing.provider))
    await requireFeatureAccess(existing.provider === "instagram" ? "integrations.instagram" : "integrations.whatsapp", org.id);
  const { error } = await db.from("integration_connections").update({
    name: parsed.name, status: "pending", is_active: true, updated_at: new Date().toISOString(),
    ...(parsed.config ? { config_encrypted: encryptIntegrationConfig(parsed.config) } : {}),
  }).eq("id", connectionId).eq("organization_id", org.id);
  if (error) throw error;
  revalidatePath("/dashboard/integracoes");
}

export async function disconnectIntegration(connectionId: string): Promise<void> {
  await requireActionPermission("integrations.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { error } = await supabase
    .from("integration_connections")
    .update({ status: "disconnected", is_active: false, updated_at: new Date().toISOString() })
    .eq("id", connectionId)
    .eq("organization_id", org.id);

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "integration_disconnected",
    p_module: "integrations",
    p_resource_type: "integration_connection",
    p_resource_id: connectionId,
  });
  revalidatePath("/dashboard/integracoes");
}

export async function testIntegrationConnection(
  connectionId: string,
): Promise<{ success: boolean; message: string }> {
  await requireActionPermission("integrations.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data: conn } = await supabase
    .from("integration_connections")
    .select("provider, status")
    .eq("id", connectionId)
    .eq("organization_id", org.id)
    .single();

  if (!conn) throw new Error("Integração não encontrada");
  if (["whatsapp_meta", "whatsapp", "instagram"].includes(conn.provider))
    await requireFeatureAccess(conn.provider === "instagram" ? "integrations.instagram" : "integrations.whatsapp", org.id);

  return {
    success: false,
    message: isLocalFunctionalTest()
      ? "Integrações externas desativadas no ambiente local de testes."
      : "A validação desta conexão está indisponível.",
  };
}

// ---------------------------------------------------------------------------
// WEBHOOK EVENTS — Consulta
// ---------------------------------------------------------------------------

export async function getWebhookEvents(filters?: {
  provider?: string;
  processed?: boolean;
  limit?: number;
}): Promise<WebhookEvent[]> {
  await requireActionPermission("integrations.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("webhook_events")
    .select("id, provider, event_type, processed, processing_error, received_at, processed_at")
    .eq("organization_id", org.id)
    .order("received_at", { ascending: false })
    .limit(filters?.limit ?? 50);

  if (filters?.provider && filters.provider !== "all") {
    query = query.eq("provider", filters.provider);
  }
  if (filters?.processed !== undefined) {
    query = query.eq("processed", filters.processed);
  }

  const { data, error } = await query;
  if (error) {
    if (error.code === "42P01") return [];
    throw error;
  }

  return data ?? [];
}

// ---------------------------------------------------------------------------
// DASHBOARD KPIs
// ---------------------------------------------------------------------------

export async function getDashboardKPIs(): Promise<DashboardKPIs> {
  await requireActionPermission("integrations.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await tenantRpc("get_dashboard_kpis", {
    p_org_id: org.id,
  });

  if (error) {
    if (error.message?.includes("does not exist")) {
      return {
        today_appointments: 0,
        week_appointments: 0,
        month_revenue: 0,
        month_new_customers: 0,
        pending_receivables: 0,
        overdue_receivables: 0,
        low_stock_products: 0,
        active_subscriptions: 0,
      };
    }
    throw error;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return {
      today_appointments: 0,
      week_appointments: 0,
      month_revenue: 0,
      month_new_customers: 0,
      pending_receivables: 0,
      overdue_receivables: 0,
      low_stock_products: 0,
      active_subscriptions: 0,
    };
  }

  return {
    today_appointments: Number(row.today_appointments ?? 0),
    week_appointments: Number(row.week_appointments ?? 0),
    month_revenue: Number(row.month_revenue ?? 0),
    month_new_customers: Number(row.month_new_customers ?? 0),
    pending_receivables: Number(row.pending_receivables ?? 0),
    overdue_receivables: Number(row.overdue_receivables ?? 0),
    low_stock_products: Number(row.low_stock_products ?? 0),
    active_subscriptions: Number(row.active_subscriptions ?? 0),
  };
}

// ---------------------------------------------------------------------------
// REPORTS — Dados das views de relatórios avançados
// ---------------------------------------------------------------------------

export async function getAppointmentsReport(period?: string) {
  await requireActionPermission("integrations.view");
  await requireFeatureAccess("reports.advanced");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("v_report_appointments_summary")
    .select("*")
    .eq("organization_id", org.id)
    .order("period", { ascending: false })
    .limit(12);

  if (period) {
    query = query.gte("period", period);
  }

  const { data, error } = await query;
  if (error) {
    if (error.code === "42P01") return [];
    throw error;
  }

  return (data ?? []).map((row) => ({
    ...row,
    total_revenue: Number(row.total_revenue ?? 0),
    avg_ticket: Number(row.avg_ticket ?? 0),
    completion_rate_pct: Number(row.completion_rate_pct ?? 0),
    no_show_rate_pct: Number(row.no_show_rate_pct ?? 0),
  }));
}

export async function getBarberRanking(period?: string) {
  await requireActionPermission("integrations.view");
  await requireFeatureAccess("reports.advanced");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("v_report_barber_ranking")
    .select("*")
    .eq("organization_id", org.id)
    .order("revenue_generated", { ascending: false })
    .limit(20);

  if (period) {
    query = query.eq("period", period);
  }

  const { data, error } = await query;
  if (error) {
    if (error.code === "42P01") return [];
    throw error;
  }

  return (data ?? []).map((row) => ({
    ...row,
    revenue_generated: Number(row.revenue_generated ?? 0),
    avg_ticket: Number(row.avg_ticket ?? 0),
    completion_rate_pct: Number(row.completion_rate_pct ?? 0),
  }));
}

export async function getServicePopularity(period?: string) {
  await requireActionPermission("integrations.view");
  await requireFeatureAccess("reports.advanced");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("v_report_service_popularity")
    .select("*")
    .eq("organization_id", org.id)
    .order("total_revenue", { ascending: false })
    .limit(20);

  if (period) {
    query = query.eq("period", period);
  }

  const { data, error } = await query;
  if (error) {
    if (error.code === "42P01") return [];
    throw error;
  }

  return (data ?? []).map((row) => ({
    ...row,
    total_revenue: Number(row.total_revenue ?? 0),
    avg_price: Number(row.avg_price ?? 0),
  }));
}

export async function getCustomerRetention() {
  await requireActionPermission("integrations.view");
  await requireFeatureAccess("reports.advanced");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await supabase
    .from("v_report_customer_retention")
    .select("*")
    .eq("organization_id", org.id)
    .order("lifetime_value", { ascending: false })
    .limit(50);

  if (error) {
    if (error.code === "42P01") return [];
    throw error;
  }

  return (data ?? []).map((row) => ({
    ...row,
    lifetime_value: Number(row.lifetime_value ?? 0),
    avg_ticket: Number(row.avg_ticket ?? 0),
    avg_days_between_visits: row.avg_days_between_visits
      ? Number(row.avg_days_between_visits)
      : null,
  }));
}

export async function getProductSalesReport(period?: string) {
  await requireActionPermission("integrations.view");
  await requireFeatureAccess("reports.advanced");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("v_report_product_sales")
    .select("*")
    .eq("organization_id", org.id)
    .order("total_revenue", { ascending: false })
    .limit(30);

  if (period) {
    query = query.eq("period", period);
  }

  const { data, error } = await query;
  if (error) {
    if (error.code === "42P01") return [];
    throw error;
  }

  return (data ?? []).map((row) => ({
    ...row,
    total_revenue: Number(row.total_revenue ?? 0),
    avg_unit_price: Number(row.avg_unit_price ?? 0),
  }));
}
