import { getSupabaseSecretKey } from "@/lib/supabase/secret-key";

import { getErrorMessage } from '@/lib/error-message';
import { NextResponse } from "next/server";
import { connection } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { processNotificationLog } from "@/lib/notifications/whatsapp-sender";
import { createModuleLogger } from "@/lib/observability/logger";

const logger = createModuleLogger("cron:notification-dispatch");

// This route uses dynamic server data

// =============================================================================
// CRON JOB: Processar fila de notification_logs e enviar mensagens
// Endpoint: /api/cron/notification-dispatch
// Método: GET ou POST
// Auth: Bearer token via CRON_SECRET env var
// Agenda: A cada 5 minutos (ver vercel.json)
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
  return handleDispatch(request);
}

export async function POST(request: Request) {
  await connection();
  return handleDispatch(request);
}

async function handleDispatch(request: Request) {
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
    logger.info("Notification dispatch started");

    // Buscar notificações pendentes na fila (queued ou failed com retries restantes)
    const {data:pendingLogs,error:queryError}=await supabase.rpc('get_dispatch_candidates',{p_limit:50});

    if (queryError) throw queryError;

    let sent = 0;
    let failed = 0;
    const skipped = 0;

    for (const logEntry of pendingLogs ?? []) {
      // Rate limiting simples: aguardar 2s entre envios WhatsApp
      // para respeitar o limite de 30 msg/min da Meta
      if (logEntry.channel === "whatsapp" && sent > 0) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }

      const result = await processNotificationLog(supabase, logEntry);

      if (result.success) {
        sent++;
      } else {
        failed++;
      }
    }

    logger.info("Notification dispatch completed", {
      total_pending: pendingLogs?.length ?? 0,
      sent,
      failed,
      skipped,
    });

    return NextResponse.json({
      success: true,
      processed_at: new Date().toISOString(),
      total_pending: pendingLogs?.length ?? 0,
      sent,
      failed,
      skipped,
    });
  } catch (error) {
    logger.fatal("Notification dispatch failed", error instanceof Error ? error : new Error(String(error)));
    return NextResponse.json(
      {
        error: "Internal server error",
        message: error instanceof Error ? getErrorMessage(error) : String(error),
      },
      { status: 500 }
    );
  }
}