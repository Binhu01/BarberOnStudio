"use server";
import { queryAll } from "@/lib/query-all";
import { tenantRpc } from "@/lib/tenant-rpc";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { z } from "zod";
import { revalidatePath } from "next/cache";

import { getActiveOrganization } from "@/lib/organizations";
import { requireAdminClient } from "@/lib/supabase/admin";
import type {
  AiConversation,
  AiMessage,
  AiSettings,
  AiInsight,
  AiUsageStats,
  UpdateAiSettingsInput,
} from "@/types/ai";
import { isAiConfigured } from "@/lib/ai/provider";

// ============================================================================
// CONTEXT HELPER
// ============================================================================

async function getCtx() {
  const context = await getActiveOrganization();
  if (!context) throw new Error("Organização não encontrada");
  const membership = context.org.membership;
  return {
    supabase: requireAdminClient(),
    userId: membership.user_id,
    orgId: context.org.id,
    role: membership.role,
    membershipId: membership.id,
  };
}

function reval() {
  revalidatePath("/dashboard/intelligence");
}

// ============================================================================
// CONVERSATIONS
// ============================================================================

export async function getConversations(): Promise<AiConversation[]> {
  await requireActionPermission("ai.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, userId, orgId } = ctx;

  const { data, error } = await supabase
    .from("ai_conversations")
    .select("*")
    .eq("user_id", userId)
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .order("updated_at", { ascending: false })
    .limit(50);

  if (error) throw new Error(error.message);
  return (data ?? []) as AiConversation[];
}

export async function getConversationById(conversationId: string): Promise<AiConversation | null> {
  await requireActionPermission("ai.view");
  const { supabase, userId, orgId } = await getCtx();
  const { data, error } = await supabase
    .from("ai_conversations")
    .select("*")
    .eq("id", conversationId)
    .eq("user_id", userId)
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .maybeSingle();
  if (error) throw error;
  return data as AiConversation | null;
}

export async function createConversation(title?: string): Promise<{ id: string }> {
  title = z.string().trim().max(200).optional().parse(title);
  await requireActionPermission("ai.manage");
  const { supabase, userId, orgId } = await getCtx();

  const { data, error } = await supabase
    .from("ai_conversations")
    .insert({
      organization_id: orgId,
      user_id: userId,
      title: title?.trim() || "Nova conversa",
    })
    .select("id")
    .single();

  if (error) throw new Error(error.message);
  reval();
  return data;
}

export async function updateConversationTitle(conversationId: string, title: string) {
  title = z.string().trim().min(1).max(200).parse(title);
  await requireActionPermission("ai.manage");
  const { supabase, userId, orgId } = await getCtx();

  const { error } = await supabase
    .from("ai_conversations")
    .update({ title: title.trim() })
    .eq("id", conversationId)
    .eq("user_id", userId)
    .eq("organization_id", orgId);

  if (error) throw new Error(error.message);
  reval();
}

export async function archiveConversation(conversationId: string) {
  await requireActionPermission("ai.manage");
  const { supabase, userId, orgId } = await getCtx();

  const { error } = await supabase
    .from("ai_conversations")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", conversationId)
    .eq("user_id", userId)
    .eq("organization_id", orgId);

  if (error) throw new Error(error.message);
  reval();
}

export async function deleteConversation(conversationId: string) {
  await requireActionPermission("ai.manage");
  const { supabase, userId, orgId } = await getCtx();
  const { data, error } = await supabase
    .from("ai_conversations")
    .delete()
    .eq("id", conversationId)
    .eq("user_id", userId)
    .eq("organization_id", orgId)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Conversa não encontrada");
  // The foreign key cascades messages only after this authorized deletion.
  reval();
}

// ============================================================================
// MESSAGES
// ============================================================================

export async function getMessages(conversationId: string): Promise<AiMessage[]> {
  await requireActionPermission("ai.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, userId, orgId } = ctx;

  // Verify conversation ownership
  const { data: conv } = await supabase
    .from("ai_conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("user_id", userId)
    .eq("organization_id", orgId)
    .single();

  if (!conv) throw new Error("Conversa não encontrada");

  const { data } = await queryAll(
    supabase
      .from("ai_messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .eq("organization_id", orgId)
      .order("created_at", { ascending: true })
      .order("id"),
  );

  return (data ?? []) as AiMessage[];
}

export async function saveUserMessage(
  conversationId: string,
  content: string,
): Promise<{ id: string }> {
  content = z.string().trim().min(1).max(12000).parse(content);
  z.string().uuid().parse(conversationId);
  await requireActionPermission("ai.manage");
  const { supabase, userId, orgId } = await getCtx();

  // Verify conversation ownership
  const { data: conv } = await supabase
    .from("ai_conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("user_id", userId)
    .eq("organization_id", orgId)
    .single();

  if (!conv) throw new Error("Conversa não encontrada");

  const { data, error } = await supabase
    .from("ai_messages")
    .insert({
      organization_id: orgId,
      conversation_id: conversationId,
      role: "user",
      content,
    })
    .select("id")
    .single();

  if (error) throw new Error(error.message);

  // Update conversation timestamp and auto-title from first message
  const { count } = await supabase
    .from("ai_messages")
    .select("*", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .eq("organization_id", orgId);

  if ((count ?? 0) <= 1) {
    const autoTitle = content.slice(0, 60) + (content.length > 60 ? "..." : "");
    await supabase
      .from("ai_conversations")
      .update({ title: autoTitle, updated_at: new Date().toISOString() })
      .eq("id", conversationId);
  } else {
    await supabase
      .from("ai_conversations")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", conversationId);
  }

  reval();
  return data;
}

// ============================================================================
// SETTINGS
// ============================================================================

export async function getAiSettings(): Promise<AiSettings | null> {
  await requireActionPermission("ai.view");
  const ctx = await getCtx();
  if (!ctx) return null;
  const { supabase, orgId } = ctx;

  const { data, error } = await supabase
    .from("ai_settings")
    .select("*")
    .eq("organization_id", orgId)
    .single();

  if (error && error.code !== "PGRST116") throw new Error(error.message);
  return (data as AiSettings) ?? null;
}

export async function updateAiSettings(input: UpdateAiSettingsInput) {
  await requireActionPermission("ai.manage");
  const { supabase, userId, orgId, role } = await getCtx();

  // Only OWNER and ADMIN can manage settings
  if (!["OWNER", "ADMIN"].includes(role)) {
    throw new Error(
      "Permissão negada: apenas proprietários e administradores podem alterar configurações da IA",
    );
  }

  const updateSchema = z.object({
    is_enabled: z.boolean().optional(),
    usage_limit_monthly: z.number().int().min(1).max(100000).optional(),
    daily_limit: z.number().int().min(1).max(10000).optional(),
    max_tokens_per_request: z.number().int().min(256).max(32768).optional(),
  });

  const parsed = updateSchema.parse(input);

  const { error } = await supabase.from("ai_settings").upsert(
    {
      organization_id: orgId,
      updated_by: userId,
      ...parsed,
    },
    { onConflict: "organization_id" },
  );

  if (error) throw new Error(error.message);
  reval();
}

// ============================================================================
// INSIGHTS
// ============================================================================

export async function getInsights(status?: string): Promise<AiInsight[]> {
  await requireActionPermission("ai.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId } = ctx;

  let query = supabase
    .from("ai_insights")
    .select("*")
    .eq("organization_id", orgId)
    .order("generated_at", { ascending: false })
    .limit(30);

  if (status) {
    query = query.filter("status", "eq", status);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as AiInsight[];
}

export async function acknowledgeInsight(insightId: string) {
  await requireActionPermission("ai.manage");
  const { supabase, orgId } = await getCtx();

  const { error } = await supabase
    .from("ai_insights")
    .update({ status: "acknowledged" })
    .eq("id", insightId)
    .eq("organization_id", orgId);

  if (error) throw new Error(error.message);
  reval();
}

export async function dismissInsight(insightId: string) {
  await requireActionPermission("ai.manage");
  const { supabase, orgId } = await getCtx();

  const { error } = await supabase
    .from("ai_insights")
    .update({ status: "dismissed" })
    .eq("id", insightId)
    .eq("organization_id", orgId);

  if (error) throw new Error(error.message);
  reval();
}

// ============================================================================
// USAGE STATS
// ============================================================================

export async function getAiUsageStats(): Promise<AiUsageStats | null> {
  await requireActionPermission("ai.view");
  const ctx = await getCtx();
  if (!ctx) return null;
  const { orgId } = ctx;

  const { data, error } = await tenantRpc("get_ai_usage_stats", {
    p_org_id: orgId,
  });

  if (error) throw new Error(error.message);
  return z
    .object({
      today_requests: z.number(),
      today_count: z.number(),
      month_requests: z.number(),
      total_cost_month: z.number(),
      total_count: z.number(),
      errors_today: z.number(),
    })
    .parse(data);
}

// ============================================================================
// CONFIGURATION STATUS
// ============================================================================

export async function getAiStatus() {
  await requireActionPermission("ai.view");
  const ctx = await getCtx();
  if (!ctx) return null;
  const { supabase, orgId, role } = ctx;

  const configured = isAiConfigured();

  const { data: settings } = await supabase
    .from("ai_settings")
    .select("is_enabled")
    .eq("organization_id", orgId)
    .single();

  return {
    is_configured: configured,
    is_enabled: settings?.is_enabled ?? false,
    needs_setup: !configured || !settings?.is_enabled,
    role,
  };
}
