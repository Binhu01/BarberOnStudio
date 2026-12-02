import { getSupabaseSecretKey } from "@/lib/supabase/secret-key";

import { firstRelation } from '@/lib/relations';

import { getErrorMessage } from '@/lib/error-message';
import { NextResponse } from "next/server";
import { connection } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createModuleLogger } from "@/lib/observability/logger";

const logger = createModuleLogger("cron:appointment-reminders");

// =============================================================================
// CRON JOB: Enfileirar lembretes de agendamento (WhatsApp + E-mail)
// Endpoint: /api/cron/appointment-reminders
// Método: GET ou POST
// Auth: Bearer token via CRON_SECRET env var
// Agenda: A cada 15 minutos (ver vercel.json)
//
// Lógica:
// 1. Busca automation_rules ativas com event_type appointment_reminder_1h
//    ou appointment_reminder_24h para cada organização
// 2. Para cada regra ativa, busca calendar_events futuros dentro da janela
//    de tempo correspondente (1h ou 24h antes do start_at)
// 3. Verifica se já existe notification_log para evitar duplicatas
// 4. Insere na fila notification_logs com status "queued"
// 5. O cron notification-dispatch processa a fila separadamente
// =============================================================================

async function verifyCronAuth(request: Request): Promise<boolean> {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret) {
    return false;
  }

  return authHeader === `Bearer ${cronSecret}`;
}

export async function GET(request: Request) {
  await connection();
  return handleReminders(request);
}

export async function POST(request: Request) {
  await connection();
  return handleReminders(request);
}

interface ReminderWindow {
  eventType: string;
  hoursBefore: number;
  windowMinutes: number; // janela de busca em minutos (para cobrir intervalo entre crons)
}

const REMINDER_WINDOWS: ReminderWindow[] = [
  { eventType: "appointment_reminder_1h", hoursBefore: 1, windowMinutes: 1440 },
  { eventType: "appointment_reminder_24h", hoursBefore: 24, windowMinutes: 1440 },
];

/**
 * Gera o corpo da mensagem de lembrete com dados do agendamento.
 */
function buildReminderMessage(
  appt: {
    title: string;
    start_at: string;
    barber_name?: string | null;
    service_name?: string | null;
    customer_name?: string | null;
  },
  hoursBefore: number
): string {
  const date = new Date(appt.start_at);
  const dateStr = date.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const timeStr = date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });

  const prefix =
    hoursBefore <= 1
      ? `⏰ *Lembrete:* Seu horário é daqui a pouco!`
      : `📅 *Lembrete:* Você tem um agendamento amanhã!`;

  const lines = [
    prefix,
    "",
    `*${appt.title || "Agendamento"}*`,
    `📆 ${dateStr}`,
    `🕐 ${timeStr}`,
  ];

  if (appt.service_name) {
    lines.push(`✂️ ${appt.service_name}`);
  }
  if (appt.barber_name) {
    lines.push(`💈 Profissional: ${appt.barber_name}`);
  }

  lines.push("", "Aguardamos você! 💈");

  return lines.join("\n");
}

/**
 * Gera o assunto e corpo do e-mail de lembrete.
 */
function buildReminderEmail(
  appt: {
    title: string;
    start_at: string;
    barber_name?: string | null;
    service_name?: string | null;
    customer_name?: string | null;
  },
  hoursBefore: number
): { subject: string; body: string } {
  const date = new Date(appt.start_at);
  const dateStr = date.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const timeStr = date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });

  const greeting = appt.customer_name
    ? `Olá, ${appt.customer_name}!`
    : "Olá!";

  const prefix =
    hoursBefore <= 1
      ? "Seu horário está chegando!"
      : "Você tem um agendamento amanhã!";

  const subject = `Barber-On — Lembrete: ${appt.title || "Agendamento"} às ${timeStr}`;

  const body = [
    greeting,
    "",
    prefix,
    "",
    `**${appt.title || "Agendamento"}**`,
    `Data: ${dateStr}`,
    `Horário: ${timeStr}`,
    appt.service_name ? `Serviço: ${appt.service_name}` : null,
    appt.barber_name ? `Profissional: ${appt.barber_name}` : null,
    "",
    "Aguardamos você!",
    "",
    "— Barber-On Studio",
  ]
    .filter(Boolean)
    .join("\n");

  return { subject, body };
}

async function handleReminders(request: Request) {
  const isAuthorized = await verifyCronAuth(request);
  if (!isAuthorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = getSupabaseSecretKey();

  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json(
      { error: "Missing Supabase credentials" },
      { status: 500 }
    );
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  try {
    logger.info("Appointment reminders cron started");

    let totalEnqueued = 0;
    let totalSkipped = 0;

    for (const window of REMINDER_WINDOWS) {
      const now = new Date();

      // Janela de tempo: appointments que começam entre
      // (now + hoursBefore - windowMinutes) e (now + hoursBefore)
      const windowEnd = new Date(
        now.getTime() + window.hoursBefore * 60 * 60 * 1000
      );
      const windowStart = new Date(
        windowEnd.getTime() - window.windowMinutes * 60 * 1000
      );

      // Buscar todas as organizações com regras ativas deste tipo
      const { data: activeRules, error: rulesError } = await supabase
        .from("automation_rules")
        .select("organization_id, channel")
        .eq("event_type", window.eventType)
        .eq("is_active", true);

      if (rulesError) {
        logger.error("Failed to fetch automation rules", rulesError);
        continue;
      }

      if (!activeRules || activeRules.length === 0) {
        continue;
      }

      // Agrupar regras por organization_id e canais
      const orgChannels = new Map<string, Set<string>>();
      for (const rule of activeRules) {
        if (!orgChannels.has(rule.organization_id)) {
          orgChannels.set(rule.organization_id, new Set());
        }
        orgChannels.get(rule.organization_id)!.add(rule.channel);
      }

      // Para cada organização com regras ativas, buscar agendamentos na janela
      for (const [orgId, channels] of orgChannels) {
        // Buscar agendamentos na janela de tempo
        const { data: appointments, error: apptError } = await supabase
          .from("calendar_events")
          .select(
            `
            id,
            title,
            start_at,
            end_at,
            status,
            customer_id,
            assigned_barber_id,
            barber_service_id
          `
          )
          .eq("organization_id", orgId)
          .in("status", ["scheduled", "confirmed"])
          .gte("start_at", windowStart.toISOString())
          .lte("start_at", windowEnd.toISOString())
          .limit(100);

        if (apptError) {
          logger.error(`Failed to fetch appointments for org ${orgId}`, apptError);
          continue;
        }

        if (!appointments || appointments.length === 0) {
          continue;
        }

        // Coletar IDs relacionados para enriquecimento
        const customerIds = [
          ...new Set(
            appointments.map((a) => a.customer_id).filter(Boolean)
          ),
        ] as string[];
        const barberIds = [
          ...new Set(
            appointments.map((a) => a.assigned_barber_id).filter(Boolean)
          ),
        ] as string[];
        const serviceIds = [
          ...new Set(
            appointments.map((a) => a.barber_service_id).filter(Boolean)
          ),
        ] as string[];

        // Buscar dados relacionados em paralelo
        const [customersResult, barbersResult, servicesResult] =
          await Promise.all([
            customerIds.length > 0
              ? supabase
                  .from("profiles")
                  .select("id, full_name, phone, email")
                  .in("id", customerIds)
              : Promise.resolve({ data: [] }),
            barberIds.length > 0
              ? supabase
                  .from("memberships")
                  .select("id, profiles:user_id(full_name)")
                  .in("id", barberIds)
              : Promise.resolve({ data: [] }),
            serviceIds.length > 0
              ? supabase
                  .from("barber_services")
                  .select("id, name")
                  .in("id", serviceIds)
              : Promise.resolve({ data: [] }),
          ]);

        const customerMap = new Map(
          (customersResult.data ?? []).map((c) => [c.id, c])
        );
        const barberMap = new Map(
          (barbersResult.data ?? []).map((b) => [b.id, b])
        );
        const serviceMap = new Map(
          (servicesResult.data ?? []).map((s) => [s.id, s])
        );

        // Para cada agendamento, verificar duplicata e enfileirar notificações
        for (const appt of appointments) {
          const customer = appt.customer_id
            ? customerMap.get(appt.customer_id)
            : null;
          const barber = appt.assigned_barber_id
            ? barberMap.get(appt.assigned_barber_id)
            : null;
          const service = appt.barber_service_id
            ? serviceMap.get(appt.barber_service_id)
            : null;

          const enrichedAppt = {
            title: appt.title,
            start_at: appt.start_at,
            barber_name: firstRelation((barber)?.profiles)?.full_name ?? null,
            service_name: service?.name ?? null,
            customer_name: customer?.full_name ?? null,
          };

          for (const channel of channels) {
            // Verificar se já existe notification_log para este evento + canal
            const { data: existingLog } = await supabase
              .from("notification_logs")
              .select("id")
              .eq("organization_id", orgId)
              .eq("event_type", window.eventType)
              .eq("channel", channel)
              .eq("related_event_id", appt.id)
              .maybeSingle();

            if (existingLog) {
              totalSkipped++;
              continue; // Já enfileirado anteriormente
            }

            // Preparar dados da notificação
            let recipientPhone: string | null = null;
            let recipientEmail: string | null = null;
            let metadata: Record<string, unknown> = {};

            if (channel === "whatsapp") {
              recipientPhone = customer?.phone ?? null;
              if (!recipientPhone) {
                totalSkipped++;
                continue; // Sem telefone, não pode enviar WhatsApp
              }
              metadata = {
                message_body: buildReminderMessage(
                  enrichedAppt,
                  window.hoursBefore
                ),
                event_type: window.eventType,
                appointment_id: appt.id,
              };
            } else if (channel === "email") {
              recipientEmail = customer?.email ?? null;
              if (!recipientEmail) {
                totalSkipped++;
                continue; // Sem e-mail, não pode enviar
              }
              const emailContent = buildReminderEmail(
                enrichedAppt,
                window.hoursBefore
              );
              metadata = {
                message_body: emailContent.body,
                email_subject: emailContent.subject,
                event_type: window.eventType,
                appointment_id: appt.id,
              };
            } else {
              continue; // Canal não suportado para lembretes
            }

            // Inserir na fila notification_logs
            const { error: insertError } = await supabase
              .from("notification_logs")
              .insert({
                organization_id: orgId,
                channel,
                event_type: window.eventType,
                recipient_type: "customer",
                recipient_id: appt.customer_id ?? null,
                recipient_phone: recipientPhone,
                recipient_email: recipientEmail,
                related_event_id: appt.id,
                metadata,
                status: "queued",
                retry_count: 0,
                max_retries: 3,
              });

            if (insertError) {
              logger.error(
                `Failed to enqueue ${channel} reminder for event ${appt.id}`,
                insertError
              );
            } else {
              totalEnqueued++;
            }
          }
        }
      }
    }

    logger.info("Appointment reminders cron completed", {
      enqueued: totalEnqueued,
      skipped: totalSkipped,
    });

    return NextResponse.json({
      success: true,
      processed_at: new Date().toISOString(),
      enqueued: totalEnqueued,
      skipped: totalSkipped,
    });
  } catch (error) {
    logger.fatal(
      "Appointment reminders cron failed",
      error instanceof Error ? error : new Error(String(error))
    );
    return NextResponse.json(
      {
        error: "Internal server error",
        message: error instanceof Error ? getErrorMessage(error) : String(error),
      },
      { status: 500 }
    );
  }
}