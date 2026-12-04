"use server";
import { queryAll } from "@/lib/query-all";
import type { TableUpdate } from "@/types/database";

import { tenantRpc } from "@/lib/tenant-rpc";

import { encryptSecret } from "@/lib/security/secrets";
import { requirePermission as requireActionPermission } from "@/lib/permissions";
import { requireFeatureAccess } from "@/lib/billing/feature-access";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { automationRuleSchema, campaignSchema } from "./schemas";
import type { AutomationRule, Campaign, NotificationLogEntry, AutomationStats } from "./schemas";
import type { z } from "zod";

// Re-export types for backward compatibility
export type { AutomationRule, Campaign, NotificationLogEntry, AutomationStats };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getOrg() {
  const result = await getOrgFromHeader();
  if (!result) return null;
  return result.org;
}

// ---------------------------------------------------------------------------
// AUTOMATION RULES — CRUD
// ---------------------------------------------------------------------------

export async function getAutomationRules(): Promise<AutomationRule[]> {
  await requireActionPermission("automations.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("automation_rules")
      .select("*")
      .eq("organization_id", org.id)
      .order("created_at", { ascending: true })
      .order("id"),
  );

  return (data ?? []).map((row) => ({
    ...row,
    delay_minutes: Number(row.delay_minutes ?? 0),
    trigger_count: Number(row.trigger_count ?? 0),
  }));
}

export async function createAutomationRule(
  input: z.infer<typeof automationRuleSchema>,
): Promise<{ id: string }> {
  await requireActionPermission("automations.manage");
  const parsed = automationRuleSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { data, error } = await supabase
    .from("automation_rules")
    .insert({
      organization_id: org.id,
      name: parsed.name,
      description: parsed.description ?? null,
      event_type: parsed.event_type,
      channel: parsed.channel,
      template_id: parsed.template_id ?? null,
      is_active: parsed.is_active,
      delay_minutes: parsed.delay_minutes,
      max_per_day: parsed.max_per_day ?? null,
      created_by: userId,
    })
    .select("id")
    .single();

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "automation_rule_created",
    p_module: "automations",
    p_resource_type: "automation_rule",
    p_resource_id: data.id,
    p_metadata: { event_type: parsed.event_type, channel: parsed.channel },
  });

  return { id: data.id };
}

export async function updateAutomationRule(
  ruleId: string,
  input: Partial<z.infer<typeof automationRuleSchema>> & { is_active?: boolean },
): Promise<void> {
  await requireActionPermission("automations.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const updates: TableUpdate<"automation_rules"> = {};
  if (input.name !== undefined) updates.name = input.name;
  if (input.description !== undefined) updates.description = input.description;
  if (input.event_type !== undefined) updates.event_type = input.event_type;
  if (input.channel !== undefined) updates.channel = input.channel;
  if (input.template_id !== undefined) updates.template_id = input.template_id;
  if (input.is_active !== undefined) updates.is_active = input.is_active;
  if (input.delay_minutes !== undefined) updates.delay_minutes = input.delay_minutes;
  if (input.max_per_day !== undefined) updates.max_per_day = input.max_per_day;

  const { error } = await supabase
    .from("automation_rules")
    .update(updates)
    .eq("id", ruleId)
    .eq("organization_id", org.id);

  if (error) throw error;
}

export async function deleteAutomationRule(ruleId: string): Promise<void> {
  await requireActionPermission("automations.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { error } = await supabase
    .from("automation_rules")
    .delete()
    .eq("id", ruleId)
    .eq("organization_id", org.id);

  if (error) throw error;
}

// ---------------------------------------------------------------------------
// CAMPAIGNS — CRUD e execução
// ---------------------------------------------------------------------------

export async function getCampaigns(filters?: {
  status?: string;
  type?: string;
}): Promise<Campaign[]> {
  await requireActionPermission("automations.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("campaigns")
    .select("*")
    .eq("organization_id", org.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (filters?.status && filters.status !== "all") {
    query = query.filter("status", "eq", filters.status);
  }
  if (filters?.type && filters.type !== "all") {
    query = query.filter("campaign_type", "eq", filters.type);
  }

  const { data, error } = await query;
  if (error) {
    if (error.code === "42P01") return [];
    throw error;
  }

  return (data ?? []).map((row) => ({
    ...row,
    total_recipients: Number(row.total_recipients ?? 0),
    sent_count: Number(row.sent_count ?? 0),
    delivered_count: Number(row.delivered_count ?? 0),
    failed_count: Number(row.failed_count ?? 0),
  }));
}

export async function createCampaign(
  input: z.infer<typeof campaignSchema>,
): Promise<{ id: string }> {
  await requireActionPermission("automations.manage");
  const parsed = campaignSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { data, error } = await supabase
    .from("campaigns")
    .insert({
      organization_id: org.id,
      name: parsed.name,
      description: parsed.description ?? null,
      campaign_type: parsed.campaign_type,
      channel: parsed.channel,
      template_id: parsed.template_id ?? null,
      custom_body: parsed.custom_body ?? null,
      custom_subject: parsed.custom_subject ?? null,
      target_filter: parsed.target_filter,
      status: parsed.scheduled_at ? "scheduled" : "draft",
      scheduled_at: parsed.scheduled_at ?? null,
      created_by: userId,
    })
    .select("id")
    .single();

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "campaign_created",
    p_module: "automations",
    p_resource_type: "campaign",
    p_resource_id: data.id,
    p_metadata: { type: parsed.campaign_type, channel: parsed.channel },
  });

  return { id: data.id };
}

export async function resolveCampaignRecipients(campaignId: string): Promise<number> {
  await requireActionPermission("automations.manage");
  requireAdminClient();
  const adminSupabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  // Verificar propriedade
  const { data: campaign } = await adminSupabase
    .from("campaigns")
    .select("id")
    .eq("id", campaignId)
    .eq("organization_id", org.id)
    .single();

  if (!campaign) throw new Error("Campanha não encontrada");

  const { data, error } = await tenantRpc("resolve_campaign_recipients", {
    p_campaign_id: campaignId,
  });

  if (error) throw error;

  return Number(data ?? 0);
}

export async function launchCampaign(campaignId: string): Promise<void> {
  await requireActionPermission("automations.manage");
  const supabase = requireAdminClient();
  const adminSupabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  // Verificar propriedade
  const { data: campaign } = await adminSupabase
    .from("campaigns")
    .select("id, status, total_recipients")
    .eq("id", campaignId)
    .eq("organization_id", org.id)
    .single();

  if (!campaign) throw new Error("Campanha não encontrada");
  if (campaign.status === "sending") throw new Error("Campanha já está em andamento");
  if (campaign.total_recipients === 0)
    throw new Error("Campanha sem destinatários. Resolva os destinatários primeiro.");

  // Atualizar status para sending
  await supabase
    .from("campaigns")
    .update({
      status: "sending",
      started_at: new Date().toISOString(),
    })
    .eq("id", campaignId);

  // Buscar destinatários pendentes e criar notification_logs
  const { data: recipients } = await queryAll(
    adminSupabase
      .from("campaign_recipients")
      .select("id, recipient_profile_id, recipient_phone, recipient_email, recipient_name")
      .eq("campaign_id", campaignId)
      .eq("status", "pending")
      .order("id"),
  );

  for (const recipient of recipients ?? []) {
    try {
      await supabase.from("notification_logs").insert({
        organization_id: org.id,
        channel: "whatsapp", // ou buscar da campanha
        recipient_type: "customer",
        recipient_id: recipient.recipient_profile_id,
        recipient_phone: recipient.recipient_phone,
        recipient_email: recipient.recipient_email,
        event_type: "campaign",
        event_reference_id: campaignId,
        status: "pending",
        campaign_id: campaignId,
        metadata: { recipient_name: recipient.recipient_name },
      });

      await supabase.from("campaign_recipients").update({ status: "sent" }).eq("id", recipient.id);
    } catch {
      await supabase
        .from("campaign_recipients")
        .update({ status: "failed", error_message: "Erro ao criar notificação" })
        .eq("id", recipient.id);
    }
  }

  // Atualizar contadores
  const { count: sentCount } = await adminSupabase
    .from("campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("status", "sent");

  await supabase
    .from("campaigns")
    .update({
      status: "completed",
      completed_at: new Date().toISOString(),
      sent_count: sentCount ?? 0,
    })
    .eq("id", campaignId);

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "campaign_launched",
    p_module: "automations",
    p_resource_type: "campaign",
    p_resource_id: campaignId,
    p_metadata: { sent: sentCount ?? 0 },
  });
}

// ---------------------------------------------------------------------------
// NOTIFICATION LOGS — Consulta e gerenciamento
// ---------------------------------------------------------------------------

export async function getNotificationLogs(filters?: {
  status?: string;
  channel?: string;
  limit?: number;
}): Promise<NotificationLogEntry[]> {
  await requireActionPermission("automations.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("notification_logs")
    .select(
      "id, channel, recipient_phone, recipient_email, event_type, status, error_message, sent_at, delivered_at, created_at",
    )
    .eq("organization_id", org.id)
    .order("created_at", { ascending: false })
    .limit(filters?.limit ?? 100);

  if (filters?.status && filters.status !== "all") {
    query = query.filter("status", "eq", filters.status);
  }
  if (filters?.channel && filters.channel !== "all") {
    query = query.filter("channel", "eq", filters.channel);
  }

  const { data, error } = await query;
  if (error) {
    if (error.code === "42P01") return [];
    throw error;
  }

  return data ?? [];
}

export async function retryFailedNotification(logId: string): Promise<void> {
  await requireActionPermission("automations.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { error } = await supabase
    .from("notification_logs")
    .update({
      status: "queued",
      error_message: null,
      retry_count: 0,
      updated_at: new Date().toISOString(),
    })
    .eq("id", logId)
    .eq("organization_id", org.id)
    .eq("status", "failed")
    .is("whatsapp_notice_key", null);

  if (error) throw error;
}

// ---------------------------------------------------------------------------
// TEMPLATES — CRUD de modelos de mensagem
// ---------------------------------------------------------------------------

export async function getNotificationTemplates(category?: string) {
  await requireActionPermission("automations.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("notification_templates")
    .select("id, name, category, channel, body, variables, is_active")
    .eq("organization_id", org.id)
    .order("name");

  if (category && category !== "all") {
    query = query.filter("category", "eq", category);
  }

  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;

  return (data ?? []).map((row) => ({
    ...row,
    variables: row.variables ?? [],
  }));
}

// ---------------------------------------------------------------------------
// STATS — Estatísticas de automação
// ---------------------------------------------------------------------------

export async function getAutomationStats(): Promise<AutomationStats> {
  await requireActionPermission("automations.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await supabase
    .from("v_automation_stats")
    .select("*")
    .eq("organization_id", org.id)
    .maybeSingle();

  if (error) {
    if (error.code === "42P01") {
      return {
        today_notifications: 0,
        today_sent: 0,
        today_delivered: 0,
        today_failed: 0,
        pending_queue: 0,
        active_rules_triggered: 0,
        completed_campaigns: 0,
        total_campaign_sends: 0,
      };
    }
    throw error;
  }

  if (!data) {
    return {
      today_notifications: 0,
      today_sent: 0,
      today_delivered: 0,
      today_failed: 0,
      pending_queue: 0,
      active_rules_triggered: 0,
      completed_campaigns: 0,
      total_campaign_sends: 0,
    };
  }

  return {
    today_notifications: Number(data.today_notifications ?? 0),
    today_sent: Number(data.today_sent ?? 0),
    today_delivered: Number(data.today_delivered ?? 0),
    today_failed: Number(data.today_failed ?? 0),
    pending_queue: Number(data.pending_queue ?? 0),
    active_rules_triggered: Number(data.active_rules_triggered ?? 0),
    completed_campaigns: Number(data.completed_campaigns ?? 0),
    total_campaign_sends: Number(data.total_campaign_sends ?? 0),
  };
}

// ---------------------------------------------------------------------------
// WHATSAPP CONFIG — Gerenciamento de configuração
// ---------------------------------------------------------------------------

export async function getWhatsappConfig(): Promise<{
  phone_number_id: string | null;
  waba_id: string | null;
  is_active: boolean;
  auto_reply_enabled: boolean;
  reminder_hours_before: number;
  expiry_reminder_days: number;
  confirmation_template: string | null;
  reminder_template: string | null;
  expiry_template: string | null;
} | null> {
  await requireActionPermission("automations.view");
  await requireFeatureAccess("integrations.whatsapp");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await supabase
    .from("whatsapp_config")
    .select(
      "phone_number_id, waba_id, is_active, auto_reply_enabled, reminder_hours_before, expiry_reminder_days, confirmation_template, reminder_template, expiry_template",
    )
    .eq("organization_id", org.id)
    .maybeSingle();

  if (error) {
    if (error.code === "42P01") return null;
    throw error;
  }

  if (!data) return null;

  return {
    phone_number_id: data.phone_number_id,
    waba_id: data.waba_id,
    is_active: data.is_active,
    auto_reply_enabled: data.auto_reply_enabled,
    reminder_hours_before: Number(data.reminder_hours_before ?? 1),
    expiry_reminder_days: Number(data.expiry_reminder_days ?? 3),
    confirmation_template: data.confirmation_template,
    reminder_template: data.reminder_template,
    expiry_template: data.expiry_template,
  };
}

export async function upsertWhatsappConfig(input: {
  phone_number_id: string;
  waba_id: string;
  access_token: string;
  is_active?: boolean;
  auto_reply_enabled?: boolean;
  reminder_hours_before?: number;
  expiry_reminder_days?: number;
}): Promise<void> {
  await requireActionPermission("automations.manage");
  await requireFeatureAccess("integrations.whatsapp");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { error } = await supabase.from("whatsapp_config").upsert({
    organization_id: org.id,
    phone_number_id: input.phone_number_id,
    waba_id: input.waba_id,
    access_token_encrypted: encryptSecret(input.access_token),
    is_active: input.is_active ?? false,
    auto_reply_enabled: input.auto_reply_enabled ?? false,
    reminder_hours_before: input.reminder_hours_before ?? 1,
    expiry_reminder_days: input.expiry_reminder_days ?? 3,
  });

  if (error) throw error;
}

// ---------------------------------------------------------------------------
// PROCESS PENDING EVENTS — Processar eventos pendentes (chamado por cron)
// ---------------------------------------------------------------------------

export async function processPendingAutomationEvents(): Promise<{ queued: number }> {
  await requireActionPermission("automations.manage");
  requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data: events, error } = await tenantRpc("get_pending_automation_events", {
    p_org_id: org.id,
  });

  if (error) {
    if (error.message?.includes("does not exist")) return { queued: 0 };
    throw error;
  }

  let queued = 0;
  for (const event of events ?? []) {
    const result = await tenantRpc("queue_automation_notification", {
      p_org_id: org.id,
      p_event_type: event.event_type,
      p_recipient_id: event.recipient_id,
      p_recipient_phone: event.recipient_phone,
      p_recipient_email: event.recipient_email,
      p_reference_id: event.reference_id,
      p_metadata: event.metadata,
    });

    if (!result.error) {
      queued += Number(result.data ?? 0);
    }
  }

  return { queued };
}
