import "server-only";
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.generated';
import { createAdminClient } from '@/lib/supabase/admin';

import { getErrorMessage } from '@/lib/error-message';
import { requireExternalServices } from '@/lib/security/local-test-mode';
import { decryptSecret } from '@/lib/security/secrets';
import { z } from "zod";
import { WHATSAPP_GRAPH_API } from "./whatsapp-graph";
// =============================================================================
// Barber-On Studio — WhatsApp Business Cloud API Sender
// =============================================================================
// Envia mensagens via WhatsApp Business Cloud API (Meta).
// Usa fetch nativo (sem dependências externas).
// Atualiza notification_logs com status de envio.
// =============================================================================

export interface WhatsappSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
  retryable?: boolean;
}

const noticePayload = z.object({
  name: z.string().regex(/^[a-z0-9_]{1,128}$/),
  phone: z.string().regex(/^55[1-9][0-9]{9,10}$/),
  parameters: z.tuple([z.string(), z.string(), z.string()]),
});
const transactionalEvents = new Set([
  "appointment_created", "appointment_confirmed", "booking_confirmed", "booking_confirmation",
  "appointment_reminder", "appointment_reminder_1h", "appointment_reminder_24h",
  "subscription_expiring", "subscription_expiring_3d", "subscription_expiring_7d",
]);

export async function sendWhatsappMessage(
  accessToken: string,
  phoneNumberId: string,
  to: string,
  message: string | { name: string; parameters: readonly string[] }
): Promise<WhatsappSendResult> {
  try {
    requireExternalServices();
    const cleanPhone = to.replace(/\D/g, "");
    const phoneWithCountry = /^[1-9][0-9]{9,10}$/.test(cleanPhone) ? `55${cleanPhone}` : cleanPhone;
    if (!/^55[1-9][0-9]{9,10}$/.test(phoneWithCountry)) {
      return { success: false, error: "Número brasileiro inválido" };
    }
    const payload = typeof message === "string"
      ? { type: "text", text: { body: message } }
      : {
          type: "template",
          template: {
            name: message.name,
            language: { code: "pt_BR" },
            components: [{ type: "body", parameters: message.parameters.map(text => ({
              type: "text",
              text: text.replace(/\s+/g, " ").trim().slice(0, 200),
            })) }],
          },
        };

    const response = await fetch(
      `${WHATSAPP_GRAPH_API}/${phoneNumberId}/messages`,
      {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: phoneWithCountry,
          ...payload,
        }),
      }
    );

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMsg =
        errorData?.error?.message ??
        `HTTP ${response.status}: ${response.statusText}`;
      return { success: false, error: errorMsg, retryable: response.status === 429 };
    }

    const data = await response.json();
    const messageId = data?.messages?.[0]?.id;

    return typeof messageId === "string" && messageId
      ? { success: true, messageId }
      : { success: false, error: "A Meta retornou uma resposta sem identificador da mensagem" };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? getErrorMessage(error) : String(error),
    };
  }
}

/**
 * Processa uma entrada da fila notification_logs: envia a mensagem e atualiza o status.
 */
export async function processNotificationLog(

  supabase: SupabaseClient<Database>,
  logEntry: {
    id: string;
    organization_id: string;
    channel: string;
    recipient_phone: string | null;
    recipient_email: string | null;
    metadata: Record<string, unknown> | null;
    event_type?: string;
    whatsapp_notice_key?: string | null;
    retry_count: number;
    max_retries: number;
  }
): Promise<{ success: boolean; error?: string }> {
  const logId = logEntry.id;

  // Verificar se já excedeu tentativas
  if (logEntry.retry_count >= logEntry.max_retries) {
    await supabase
      .from("notification_logs")
      .update({
        status: "failed",
        error_message: `Exceeded max retries (${logEntry.max_retries})`,
        failed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", logId);
    return { success: false, error: "Max retries exceeded" };
  }

  const {data:claimed,error:claimError}=await supabase.rpc('claim_notification',{p_id:logId});
  if(claimError) return {success:false,error:'Failed to claim notification'};
  if(!claimed) return {success:false,error:'Notification already claimed or not ready'};

  if (logEntry.channel === "whatsapp") {
    let automatedMessage: z.infer<typeof noticePayload> | undefined;
    // Cron has no user session: bind the feature check to the persisted job's tenant.
    let enabled = false;
    try {
      const admin = createAdminClient();
      if (admin) {
        const { data: job, error: jobError } = await admin
          .from("notification_logs")
          .select("organization_id")
          .eq("id", logId)
          .maybeSingle();
        if (!jobError && job?.organization_id === logEntry.organization_id) {
          const { data, error } = await admin.rpc("check_entitlement", {
            p_org_id: job.organization_id,
            p_feature_key: "integrations.whatsapp",
          });
          enabled = !error && data === true;
        }
      }
    } catch {
      enabled = false;
    }
    if (!enabled) {
      await supabase.from("notification_logs").update({
        status: "failed",
        error_message: "WhatsApp indisponível na assinatura atual",
        retry_count: logEntry.retry_count + 1,
        failed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", logId).eq("organization_id", logEntry.organization_id);
      return { success: false, error: "WhatsApp feature unavailable" };
    }

    if (logEntry.whatsapp_notice_key) {
      const { data, error } = await supabase.rpc("get_whatsapp_notice_payload", { p_id: logId });
      const parsed = noticePayload.safeParse(data);
      if (error) {
        await supabase.from("notification_logs").update({
          status: "failed", error_message: "Não foi possível verificar o aviso",
          retry_count: logEntry.retry_count + 1, failed_at: new Date().toISOString(),
        }).eq("id", logId);
        return { success: false, error: "Não foi possível verificar o aviso" };
      }
      if (parsed.success) automatedMessage = parsed.data;
    }

    const needsTemplate = !!logEntry.whatsapp_notice_key ||
      (logEntry.event_type !== undefined && transactionalEvents.has(logEntry.event_type));
    if (needsTemplate && !automatedMessage) {
      const error = "Aviso cancelado: sem elegibilidade, autorização vigente ou modelo configurado";
      await supabase.from("notification_logs").update({ status: "cancelled", error_message: error }).eq("id", logId);
      return { success: false, error };
    }
    if (!logEntry.recipient_phone) {
      await supabase
        .from("notification_logs")
        .update({
          status: "failed",
          error_message: "No recipient phone number",
          failed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", logId);
      return { success: false, error: "No recipient phone" };
    }

    // Buscar config do WhatsApp da organização
    const { data: config, error: configError } = await supabase
      .from("whatsapp_config")
      .select("access_token_encrypted, phone_number_id, is_active")
      .eq("organization_id", logEntry.organization_id)
      .maybeSingle();

    if (configError || !config || !config.is_active) {
      const errorMsg = !config
        ? "WhatsApp config not found"
        : !config.is_active
          ? "WhatsApp integration is disabled"
          : "Unknown config error";

      await supabase
        .from("notification_logs")
        .update({
          status: "failed",
          error_message: errorMsg,
          retry_count: logEntry.retry_count + 1,
          failed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", logId);
      return { success: false, error: errorMsg };
    }

    // O segredo é descriptografado somente no servidor.
    let accessToken: string;
    try { accessToken = decryptSecret(config.access_token_encrypted as string); }
    catch { await supabase.from("notification_logs").update({status:"failed",error_message:"Salve novamente a configuração de integração",retry_count:logEntry.retry_count+1}).eq("id",logId); return {success:false,error:"Invalid encrypted integration token"}; }
    const phoneNumberId = config.phone_number_id as string;
    const messageBody =
      (logEntry.metadata as Record<string, unknown>)?.message_body as string ??
      "Você tem uma nova mensagem.";

    const result = await sendWhatsappMessage(
      accessToken,
      phoneNumberId,
      automatedMessage?.phone ?? logEntry.recipient_phone,
      automatedMessage ?? messageBody
    );

    if (result.success) {
      await supabase
        .from("notification_logs")
        .update({
          status: "sent",
          error_message: null,
          provider_message_id: result.messageId ?? null,
          sent_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", logId);
      return { success: true };
    } else {
      await supabase
        .from("notification_logs")
        .update({
          status: "failed",
          error_message: result.error ?? "Unknown send error",
          retry_count: needsTemplate && !result.retryable ? logEntry.max_retries : logEntry.retry_count + 1,
          ...(needsTemplate && result.retryable && { scheduled_at: new Date(Date.now() + 60_000).toISOString() }),
          failed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", logId);
      return { success: false, error: result.error };
    }
  }

  if (logEntry.channel === "email") {
    // Importar dinamicamente para evitar dependência circular
    const { processEmailNotification } = await import("./email-sender");
    return processEmailNotification(supabase, logEntry);
  }

  // Canal não suportado ainda (sms)
  await supabase
    .from("notification_logs")
    .update({
      status: "failed",
      error_message: `Channel "${logEntry.channel}" not yet implemented`,
      retry_count: logEntry.retry_count + 1,
      failed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", logId);
  return {
    success: false,
    error: `Channel "${logEntry.channel}" not yet implemented`,
  };
}
