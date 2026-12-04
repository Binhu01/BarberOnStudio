"use server";
import { getActiveOrganization } from '@/lib/organizations';


import { createClient } from "@/lib/supabase/server";
import { chatCompletion, isAiConfigured } from "./provider";
import { requireOrganizationPermission } from "@/lib/permissions";
import { reserveAiRequest } from "@/lib/ai/quota";


async function getCtx() {
 await requireOrganizationPermission("ai.view");
 await requireOrganizationPermission("ai.manage");
 const supabase = await createClient();
 const { data: { user } } = await supabase.auth.getUser();
 if (!user) throw new Error("Não autenticado");

 const active = await getActiveOrganization();
 if (!active) throw new Error('Organização não encontrada');
 return { supabase, user, orgId: active.org.id };
}

// ============================================================================
// RECORD USAGE
// ============================================================================

async function recordUsage(params: {
 orgId: string;
 userId: string;
 operationType: string;
 inputTokens?: number;
 outputTokens?: number;
 status?: string;
 errorMessage?: string;
}) {
 const supabase = await createClient();
 await supabase.rpc("record_ai_usage", {
 p_org_id: params.orgId,
 p_user_id: params.userId,
 p_provider: "anthropic",
 p_model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514",
 p_operation_type: params.operationType,
 p_input_tokens: params.inputTokens ?? null,
 p_output_tokens: params.outputTokens ?? null,
 p_status: params.status ?? "success",
 p_error_message: params.errorMessage ?? null,
 });
}

export async function generateInsight(prompt: string, orgId: string, userId: string): Promise<string> {
 const ctx = await getCtx();
 if (orgId !== ctx.orgId || userId !== ctx.user.id)
   throw new Error("Contexto da IA inválido");
 if (!isAiConfigured()) {
 throw new Error("IA não configurada");
 }

 const hasQuota = await reserveAiRequest();
 if (!hasQuota) {
 throw new Error("Limite de uso atingido");
 }

 const result = await chatCompletion({
 messages: [{ role: "user", content: prompt }],
 maxTokens: 2048,
 });

 await recordUsage({
 orgId,
 userId,
 operationType: "insight",
 inputTokens: result.inputTokens,
 outputTokens: result.outputTokens,
 });

 return result.content;
}
